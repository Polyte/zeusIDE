/**
 * `@zeuide/ai-gateway/node` — backend-only helpers.
 *
 * Not re-exported from the package root, so browser bundles never pull `fs`.
 */
export {
  CustomModelStore,
  customModelsDir,
  getCustomModelStore,
  __resetCustomModelStoreForTests,
} from './custom-model-store.js';
