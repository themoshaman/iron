# Editor setup

The server uses standard input and output. Command is node, followed by the absolute path to iron.js and then lsp. The document language identifier is iron and the file pattern is *.iron. No registry installation, workspace code execution, or network access is needed for the server.

## VS Code

From the project directory, run the development adapter in a separate extension host.

~~~sh
code --extensionDevelopmentPath="$PWD/editors/vscode" examples/effects.iron
~~~

Keep the project together. The adapter imports the same server and IRON passes from the parent folder. Enable inlay hints if hidden. To try a repair, remove the needs clause from the public sample function and inspect the Quick Fix. Applying a capability change is a developer decision.

## Neovim

Load editors/iron.lua with the luafile command before opening an IRON file. The adapter uses vim.lsp.start. Use your normal LSP code action and format commands.

## JetBrains

If your product supports custom language servers, register the stdio command above and associate *.iron. For IntelliJ, see [language server connections](https://www.jetbrains.com/help/idea/language-servers.html). Product support affects which features appear.

## Validation boundary

The stdio harness exercises initialize, Unicode input, ranged edits, diagnostics, inlay hints, code actions, a clean recheck and shutdown. Interactive editor integrations were not launched in this build environment. Sub-50 ms is a latency target for warm edits. No timing guarantee applies to UI rendering, opening documents or large changes.

## Foundry local extension package

Generate a relocatable VSIX with `iron vscode -o iron.vsix`; install it explicitly
with `code --install-extension iron.vsix` or via the editor's Install from VSIX
menu. No Marketplace, npm or workspace code is needed. The package contains the
same LSP implementation and IRON-authored passes as the release. See
DX-FOUNDRY.md for install instructions, stale-fix behavior and tested limits.
