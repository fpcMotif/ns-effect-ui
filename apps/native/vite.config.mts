import { typescriptConfig } from '@nativescript/vite/typescript';
import { masonPostcssPlugins } from '@nstudio/nativescript-effect-ui/postcss';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig, mergeConfig, type UserConfig } from 'vite';

const appDir = import.meta.dirname;
const workspaceRoot = resolve(appDir, '../..');
const appPkg = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8'));
const rootPkg = JSON.parse(readFileSync(join(workspaceRoot, 'package.json'), 'utf8'));
const appDeps = Object.keys(appPkg.dependencies ?? {});
const rootDeps = Object.keys(rootPkg.dependencies ?? {});

// Exclude any root-only packages (e.g. vitest/happy-dom) from NativeScript vendor pre-bundling.
process.env['NS_VENDOR_EXCLUDE'] = rootDeps.filter((dep) => !appDeps.includes(dep)).join(',');

export default defineConfig(({ mode }): UserConfig => {
  const base = typescriptConfig({ mode });
  return mergeConfig(base, {
    define: {
      __WINDOWS__: false,
      __LINUX__: false,
    },
    plugins: [
      {
        name: 'ns-mason-postcss',
        enforce: 'post',
        config(cfg) {
          // Runs after `@nativescript/vite`'s `externalConfigsPlugin` (normal
          // phase) and replaces PostCSS before Vite caches CSS options.
          cfg.css = {
            ...cfg.css,
            postcss: {
              plugins: masonPostcssPlugins({ projectRoot: appDir }),
            },
          };
        },
      },
    ],
    resolve: {
      dedupe: ['@nativescript/core', '@triniwiz/nativescript-masonkit', 'effect', '@effect/ui'],
    },
    server: {
      fs: {
        allow: [workspaceRoot],
      },
    },
    build: {
      rolldownOptions: {
        output: {
          keepNames: true,
        },
      },
    },
  });
});
