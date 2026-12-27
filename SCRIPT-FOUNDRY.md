# Quick scripts in IRON 0.8

The short path runs the same parser, type checker, effect checker and interpreter
as normal applications. No mandatory proof, build, package manifest, project
configuration or external services.

```sh
iron eval 'sum([n*n for n in range(1,6)])'
iron -e '2 + 3'
iron script examples/foundry/script.iron -- IRON developer
printf '%s\n' 'emit "hello"' | iron script -
```

A script can start with `#!/usr/bin/env iron` when used through the CLI, and
`iron run script.iron` remains the regular entry point. Positional arguments
after `--` are supplied as the typed JSON input `args`; declare
`input args: [Text] = []` to accept them. `--input DATA.json` supplies other
typed inputs. No shell interpolation or JavaScript eval is used.

There are no implicit operating system permissions. Pass `--clock`,
`--random`, or `--read-root DIRECTORY` to grant those exact operations to a
script. The file grant accepts small, regular UTF-8 text files, refuses
absolute paths, paths outside the root, and resolved symlinks. It is a host
policy, not a kernel sandbox against a hostile concurrent filesystem;
the native proof/sandbox commands are separate. There is no write or
shell-execution grant. Script output and file read sizes remain bounded.

To start enforcing stronger policies, add `--strict` (static refinement
checks) or `--policy` (release guard/verification policy) to the same
script. Existing `iron check`, `iron verify`, `iron certify` and
`iron sandbox-native` workflows still apply to supported code. They do
not certify every interpreted program or its arbitrary host effects.

Tests cover real CLI invocation, argument boundaries, stdin, expressions,
type and arithmetic failures, explicit clock/random grants, allowed and
outside-root file reads, symlinks, strict mode and release policy.

## What this is not

This is not Python source compatibility, shell command execution, a
persistent REPL, or an unlimited native runtime. IRON's configurable
resource bounds and safe integer model are deliberately retained.

Strict JSON adapters are also available to scripts via the named Json
operations. For example:

```iron
use Json.getInt
emit getInt("{\"total\":42}", "/total")
```

The host validates JSON size, structure, duplicate keys and exact Int results.
