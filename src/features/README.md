Each feature owns its pages, components, stores, composables, services and types.
Expose the public API in `index.ts` and define routes in `routes.ts`.

Use `loadAsyncImportWithRetry` from `@/shared/ui/async` for lazy routes and
`createAsyncComponent` from the same module for lazy Vue components.
When two routes need the same subscriptions, share the container loader.
For example, Explore imports `loadDemeterDataContainer` and `loadPoolContainer`
from `@/features/pool`. Each mounted container manages its own subscriptions.

Legacy dependencies must stay explicit and temporary.
