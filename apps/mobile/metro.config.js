/**
 * Metro configuration for the BorderWorth monorepo.
 *
 * npm workspaces hoists dependencies to the repo root and symlinks the local
 * packages into node_modules. Metro needs to be told about both: `watchFolders`
 * so it picks up edits to `packages/*` source, and `nodeModulesPaths` so it
 * resolves hoisted dependencies from the root.
 *
 * The workspace packages are source-only (`main: src/index.ts`, no build step),
 * so Metro transpiles their TypeScript directly — which is why there is no
 * watch/build task to run alongside `expo start`.
 */

const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot];

config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];

// Prefer the app's own copy of a dependency when both exist, so a hoisted
// duplicate of React cannot produce two renderers.
config.resolver.disableHierarchicalLookup = false;

module.exports = config;
