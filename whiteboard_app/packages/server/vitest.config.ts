import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    {
      name: 'node-sqlite-shim',
      enforce: 'pre',
      resolveId(id) {
        if (id === 'node:sqlite' || id === 'sqlite') {
          return '\0node-sqlite-builtin';
        }
      },
      load(id) {
        if (id === '\0node-sqlite-builtin') {
          return `const mod = process.getBuiltinModule('node:sqlite');\nexport const DatabaseSync = mod.DatabaseSync;\nexport default mod;\n`;
        }
      },
    },
  ],
});
