import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, realpath, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';

const pendingMutations = new Map();

export async function readStudio(root) {
  try {
    return JSON.parse(await readFile(join(root, 'studio.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { products: [], ideas: [] };
    }
    throw error;
  }
}

async function saveStudio(root, state) {
  const contents = JSON.stringify(state);
  const temporaryPath = join(root, `.studio-${randomUUID()}.tmp`);
  const directory = await open(root, 'r');
  try {
    const file = await open(temporaryPath, 'wx', 0o600);
    let renamed = false;
    try {
      try {
        await file.writeFile(contents, 'utf8');
        await file.sync();
      } finally {
        await file.close();
      }

      await rename(temporaryPath, join(root, 'studio.json'));
      renamed = true;
      await directory.sync();
    } finally {
      if (!renamed) {
        await unlink(temporaryPath);
      }
    }
  } finally {
    await directory.close();
  }
}

export async function changeStudio(root, mutation) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const directory = await realpath(root);
  const previous = pendingMutations.get(directory) ?? Promise.resolve();
  const change = previous.then(async () => {
    const state = await readStudio(directory);
    const result = await mutation(state);
    await saveStudio(directory, state);
    return result;
  });
  const settled = change.catch(() => {});
  pendingMutations.set(directory, settled);

  try {
    return await change;
  } finally {
    if (pendingMutations.get(directory) === settled) {
      pendingMutations.delete(directory);
    }
  }
}

export function fileStudioStore(root) {
  return {
    read: () => readStudio(root),
    change: mutation => changeStudio(root, mutation),
  };
}
