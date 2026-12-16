# Product vision

A workflow author should be able to answer three questions before trusting a run: what can run now, what needs a human decision, and what stays blocked if that decision is denied?

The first user is a developer or operator trying a small workflow locally. The first experience starts with an example, shows each step and dependency, and lets the user approve or reject an explicit gate. The result exposes the order of state transitions and the final state of every step. A reset clears decisions so the user can replay the same workflow.

The initial milestone covers deterministic simulation of finite dependency graphs. Task execution is simulated. External commands, network calls, model calls, persistence, authentication, and multi-user collaboration are outside this milestone.

The milestone succeeds when a reviewer can reproduce both gate outcomes in the browser and independently verify that the Rust engine returns equivalent results for the same inputs.
