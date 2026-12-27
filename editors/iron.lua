-- Load this file in Neovim with :luafile /absolute/path/to/iron/editors/iron.lua
local here = vim.fn.fnamemodify(debug.getinfo(1, "S").source:sub(2), ":p:h:h")
vim.filetype.add({extension={iron="iron"}})
vim.api.nvim_create_autocmd("FileType", {
  pattern="iron",
  group=vim.api.nvim_create_augroup("NovaIronLocal", {clear=true}),
  callback=function(event)
    vim.lsp.start({
      name="iron",
      cmd={"node", here.."/iron.js", "lsp"},
      root_dir=vim.fn.fnamemodify(vim.api.nvim_buf_get_name(event.buf),":p:h"),
      on_attach=function(_, buf)
        if vim.lsp.inlay_hint and vim.lsp.inlay_hint.enable then
          vim.lsp.inlay_hint.enable(true,{bufnr=buf})
        end
      end
    },{bufnr=event.buf})
  end
})
