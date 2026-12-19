import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const imageIdPattern = /^sha256:[a-f0-9]{64}$/;
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const productLabel = 'io.forgegentic.studio.product';
const deploymentLabel = 'io.forgegentic.studio.deployment';

async function docker(args) {
  let endpoint = process.env.DOCKER_CONTEXT ? undefined : process.env.DOCKER_HOST;
  if (!endpoint) {
    const { stdout } = await execFileAsync('docker', [
      'context', 'inspect', '--format', '{{.Endpoints.docker.Host}}',
    ], { timeout: 3000, maxBuffer: 8192 });
    endpoint = stdout.trim();
  }
  if (!endpoint.startsWith('unix:///') || /[\r\n\0]/.test(endpoint)) {
    throw new Error('The Studio Docker provider requires a local Unix socket');
  }
  const env = { ...process.env };
  delete env.DOCKER_CONTEXT;
  delete env.DOCKER_HOST;
  const { stdout } = await execFileAsync('docker', ['--host', endpoint, ...args], {
    timeout: 15_000, maxBuffer: 1024 * 1024, env,
  });
  return stdout;
}

function isMissing(error, kind, identifier) {
  if (error.code !== 1 || typeof error.stderr !== 'string') return false;
  const message = error.stderr.trim();
  return message === `Error: No such ${kind}: ${identifier}`
    || message === `Error response from daemon: No such ${kind}: ${identifier}`
    || message === `Error: No such object: ${identifier}`;
}

async function inspect(kind, identifier) {
  let output;
  try {
    output = await docker([kind, 'inspect', '--', identifier]);
  } catch (error) {
    if (isMissing(error, kind, identifier)) return null;
    throw error;
  }

  const records = JSON.parse(output);
  if (!Array.isArray(records) || records.length !== 1 || !records[0]) {
    throw new Error(`Unexpected Docker ${kind} inspect response`);
  }
  return records[0];
}

function studioName(productId, id) {
  if (typeof productId !== 'string' || !uuidPattern.test(productId)
      || typeof id !== 'string' || !uuidPattern.test(id)) {
    throw new TypeError('Expected UUIDs for productId and id');
  }
  return `forgegentic-studio-${id.toLowerCase()}`;
}

function validatePort(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new TypeError('Expected an integer TCP port from 1 to 65535');
  }
}

async function ownedContainer(name, productId, id) {
  const current = await inspect('container', name);
  const legacyName = `forgentic-studio-${id.toLowerCase()}`;
  const container = current ?? await inspect('container', legacyName);
  if (!container) return null;

  const labels = container.Config?.Labels;
  const expectedName = current ? name : legacyName;
  const requiredProduct = current ? productLabel : 'io.forgentic.studio.product';
  const requiredDeployment = current ? deploymentLabel : 'io.forgentic.studio.deployment';
  if (container.Name !== `/${expectedName}` || labels?.[requiredProduct] !== productId
      || labels?.[requiredDeployment] !== id
      || typeof container.Id !== 'string' || !/^[a-f0-9]{64}$/.test(container.Id)) {
    throw new Error(`Docker container ownership mismatch for ${expectedName}`);
  }
  return container;
}

function publishedUrl(container, port) {
  const bindings = container.NetworkSettings?.Ports?.[`${port}/tcp`];
  const binding = bindings?.[0];
  if (!Array.isArray(bindings) || bindings.length !== 1 || binding?.HostIp !== '127.0.0.1'
      || typeof binding.HostPort !== 'string' || !/^[0-9]{1,5}$/.test(binding.HostPort)) {
    throw new Error('Expected one Docker port binding on 127.0.0.1');
  }
  const hostPort = Number(binding.HostPort);
  validatePort(hostPort);
  return `http://127.0.0.1:${hostPort}`;
}

export async function inspectImage(image, revision) {
  if (typeof image !== 'string' || !image.trim()) {
    throw new TypeError('Expected a Docker image reference');
  }
  if (typeof revision !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(revision)) {
    throw new TypeError('Expected a full commit ID');
  }

  const localImage = await inspect('image', image);
  if (localImage?.Config?.Labels?.['org.opencontainers.image.revision'] !== revision) return null;
  if (Object.keys(localImage.Config?.Volumes ?? {}).length) {
    throw new Error('Images declaring persistent volumes are outside the local provider scope');
  }
  if (typeof localImage.Id !== 'string' || !imageIdPattern.test(localImage.Id)) {
    throw new Error('Unexpected Docker image ID');
  }
  return { imageId: localImage.Id };
}

export async function startContainer({ imageId, productId, id, port }) {
  if (typeof imageId !== 'string' || !imageIdPattern.test(imageId)) {
    throw new TypeError('Expected a SHA256 Docker image ID');
  }
  const name = studioName(productId, id);
  validatePort(port);

  let container = await ownedContainer(name, productId, id);
  if (!container) {
    await docker([
      'run', '--pull=never', '--detach', '--name', name,
      '--label', `${productLabel}=${productId}`,
      '--label', `${deploymentLabel}=${id}`,
      '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128',
      '--memory=256m', '--cpus=1', '--publish', `127.0.0.1::${port}`,
      imageId,
    ]);
    container = await ownedContainer(name, productId, id);
  }

  if (!container?.State?.Running || container.Image !== imageId) {
    throw new Error(`Expected a running container using ${imageId} for ${name}`);
  }
  return { containerId: container.Id, url: publishedUrl(container, port) };
}

export async function stopContainer({ productId, id, imageId, containerId }) {
  const name = studioName(productId, id);
  const container = await ownedContainer(name, productId, id);
  if (!container) return;
  if ((imageId && imageId !== container.Image) || (containerId && containerId !== container.Id)) throw new Error('Container identity changed');

  // Remove by immutable ID so a replacement with the same name is never removed.
  try {
    await docker(['container', 'rm', '--force', container.Id]);
  } catch (error) {
    if (!isMissing(error, 'container', container.Id)) throw error;
  }
}

export async function containerStatus({ productId, id, port, healthPath, imageId, containerId, functionalPath, functionalBody }) {
  const name = studioName(productId, id);
  validatePort(port);
  if (typeof healthPath !== 'string' || !healthPath.startsWith('/')
      || healthPath.startsWith('//') || /[\\\u0000-\u0020\u007f]/.test(healthPath)) {
    throw new TypeError('Expected an absolute HTTP health path');
  }

  const container = await ownedContainer(name, productId, id);
  if (!container) return { url: null, healthy: false, category: 'missing' };
  if ((imageId && container.Image !== imageId) || (containerId && container.Id !== containerId)) {
    throw new Error('Container identity changed');
  }
  if (!container.State?.Running) return { url: null, healthy: false, category: 'stopped' };

  const url = publishedUrl(container, port);
  const evidence = { url, containerId: container.Id, imageId: container.Image, healthy: false };
  let stage = 'health';
  try {
    const request = path => fetch(url + path, { redirect: 'manual', signal: AbortSignal.timeout(2000) });
    const response = await request(healthPath);
    evidence.healthStatus = response.status;
    await response.body?.cancel();
    if (!response.ok) return { ...evidence, category: stage };
    if (functionalPath !== undefined) {
      stage = 'functional';
      if (!/^\/[a-zA-Z0-9/_-]*$/.test(functionalPath) || functionalPath.includes('//')
          || functionalPath === healthPath || !functionalBody) return { ...evidence, category: stage };
      const result = await request(functionalPath);
      evidence.functionalStatus = result.status;
      const expected = Buffer.from(functionalBody);
      let offset = 0;
      for await (const chunk of result.body ?? []) {
        if (!expected.subarray(offset, offset + chunk.length).equals(chunk)) return { ...evidence, category: stage };
        offset += chunk.length;
      }
      if (!result.ok || offset !== expected.length) return { ...evidence, category: stage };
      evidence.functionalPassed = true;
    }
    return { ...evidence, healthy: true, category: null };
  } catch (error) {
    return { ...evidence, category: stage + (error.name === 'TimeoutError' ? '-timeout' : '-unreachable') };
  }
}
