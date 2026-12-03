# Velvetfin architecture

Velvetfin’s server component is a Jellyfin plugin. It makes the browser assets
available through the user’s Jellyfin server. The browser component enhances the
existing web client and uses Jellyfin’s own authentication, API and navigation.

## Server

| Component | Responsibility |
|---|---|
| [Plugin](../plugin/src/Jellyfin.Plugin.Velvetfin/Plugin.cs) and [service registration](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/ServiceRegistrator.cs) | Initialize plugin configuration and register the web middleware with Jellyfin. |
| [Middleware](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/VelvetfinMiddleware.cs) and [host settings](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/HostSettings.cs) | Check server network policy and web compatibility before exposing assets and injecting a supported web page. |
| [Settings API](../plugin/src/Jellyfin.Plugin.Velvetfin/Api/VelvetfinController.cs) | Serves the settings schema and authenticated configuration data. It filters default-hidden library IDs to those visible to the requesting account. The legacy `textTitles` is empty so older web clients keep Jellyfin's stored artwork visible. |
| [Admin preferences API](../plugin/src/Jellyfin.Plugin.Velvetfin/Api/AdminPreferencesController.cs) | Admin-only endpoint returning server-configured hidden-library defaults evaluated for a requested user. |
| [Service logos API & store](../plugin/src/Jellyfin.Plugin.Velvetfin/Api/ServiceLogosController.cs) | Serves and validates admin-uploaded local streaming service logos (`Logos/ServiceLogoStore.cs`) with zero external network access. |
| [Home reads API](../plugin/src/Jellyfin.Plugin.Velvetfin/Api/HomeReadsController.cs) | Batches up to eight read-only Home queries. It uses the authenticated account from Jellyfin and runs the corresponding native actions so they enforce the same library permissions as direct reads. |
| [Configuration journal](../plugin/src/Jellyfin.Plugin.Velvetfin/Configuration/ConfigurationJournal.cs) | Recovers the previous or completed configuration when saving is interrupted. |
| [Retired English logo task](../plugin/src/Jellyfin.Plugin.Velvetfin/Logos/EnglishLogosTask.cs) | Keeps the scheduled-task key for existing installations and leaves Jellyfin's artwork and earlier backups in place. |

## Browser

[The build](../tools/build-web.mjs) assembles [boot.ts](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/boot.ts),
[main.ts](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/main.ts), seven on-demand feature chunks (`customize`, `details`, `repairs`, `browse`, `services`, `preview`, `sidebar`), and the [style fragments](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/styles). It writes
the generated JavaScript and CSS into [Assets](../plugin/src/Jellyfin.Plugin.Velvetfin/Assets), where the plugin
project embeds them. Boot handles early appearance and Home startup. Main wires
native events to the long-lived state and per-view controllers, while Browse also hosts Velvetfin's sortable/filterable grid on built-in video library pages (`ui/browse/library-host.ts`).

```mermaid
flowchart LR
    Session[Native client and session] --> Prefs[Scoped preferences]
    Prefs --> Visibility[Verified library visibility]
    Visibility --> Data[Catalog and row loaders]
    Data --> Views[Home, Browse, Details, and previews]
    State[User state and recent writes] --> Views
```

| Module | Responsibility |
|---|---|
| [session](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/session), [storage](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/storage) | Observe the native server, user, and API client. Scope cache keys and lifetimes to their owners. |
| [prefs](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/prefs), [visibility](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/visibility) | Read personal and server settings. Confirm hidden-library selections and item membership before affected rows publish. |
| [data](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/data) | Read and merge native pages and row feeds. Keep user-state overlays and write revisions separate from catalog item data. |
| [router](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/router), [UI](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui) | Follow native navigation. The runtime lifecycle wires native events, and each mounted view owns rendering, keyboard focus and cleanup. |
| [core](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/core) | Provide shared lifetime and scheduler primitives so requests, listeners and deferred work can retire with their owners. |
| [theme](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/theme), [accessibility](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/accessibility) | Apply appearance tokens, follow Jellyfin’s stylesheet changes and provide scoped native accessibility fixes. |

## Async ownership

- Capture a session before starting async work. A server, account or API
  client change retires the old session. Give mounted controllers a child
  lifetime and abort it when the view retires.
- Pass the captured `AbortSignal` through reads and deferred work. The
  [shared item reader](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/data/item-request.ts) fences the native transport
  before dispatch and after settlement because Jellyfin’s `getJSON` method
  exposes no signal option. Shared reads can continue for other consumers
  while a retired view releases its wait.
- The [Home read queue](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/data/home-reads.ts)
  batches compatible startup reads within one session. A retired view stops
  waiting on its reads. A retired session also clears unsent reads and aborts
  its in-flight batch. Direct Jellyfin reads remain available when batching is
  unavailable.
- Check membership generation and ownership before publishing a result,
  storing it in a cache, or repainting a view. Keep request provenance when
  copying an item so a delayed response cannot overwrite newer user state.
- Keep deferred jobs under [the scheduler](../plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/core/scheduler.ts). Release
  browser watchers and pending callbacks with the controller or session that
  owns them.
