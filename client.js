/**
 * Browser half of dsh-workbuddy-model — layout only.
 *
 * The plugin advertises two providers: `workbuddy-account` ("WorkBuddy", CN)
 * and `workbuddy-ai` ("WorkBuddy AI", international). DSH's model menu stacks
 * provider groups vertically; this stylesheet lays the groups out as
 * side-by-side columns so provider headings run horizontally and each
 * provider's model ids list vertically underneath, scrolling independently.
 *
 * It matches only structural hooks the model menu already exposes
 * (`[data-model-menu]`, `[role="menu"]`, `[data-menu-group]`), so it never
 * depends on hashed CSS-module class names. Everything is removed again when
 * the plugin is disabled.
 */
window.__ModuleLoader__.load({
  id: 'dsh-workbuddy-model',
  factory: function (require) {
    var module = { exports: {} }
    var exports = module.exports

    var STYLE_ID = 'dsh-workbuddy-model-menu-layout'

    var LAYOUT_CSS = [
      '/* WorkBuddy model menu: providers as side-by-side columns, models vertical. */',
      '[data-model-menu] {',
      '  max-width: min(660px, calc(100vw - 24px)) !important;',
      '  max-height: min(440px, calc(100dvh - 96px)) !important;',
      '}',
      '',
      '[data-model-menu] [role="menu"]:has(> [data-menu-group]) {',
      '  display: flex !important;',
      '  flex-direction: row !important;',
      '  align-items: stretch !important;',
      '  gap: 0 !important;',
      '  flex: 1 1 auto !important;',
      '  min-height: 0 !important;',
      '  overflow: hidden !important;',
      '}',
      '',
      '[data-model-menu] [role="menu"] > [data-menu-group] {',
      '  display: flex !important;',
      '  flex-direction: column !important;',
      '  flex: 1 1 250px !important;',
      '  width: 250px !important;',
      '  min-width: 0 !important;',
      '  max-height: 100% !important;',
      '  overflow-x: hidden !important;',
      '  overflow-y: auto !important;',
      '  overscroll-behavior: contain;',
      '  scrollbar-width: thin;',
      '}',
      '',
      '[data-model-menu] [role="menu"] > [data-menu-group] + [data-menu-group] {',
      '  margin-top: 0 !important;',
      '  border-left: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.18));',
      '}',
      '',
      '[data-model-menu] [data-menu-group] > [data-menu-group-heading] {',
      '  flex: 0 0 auto !important;',
      '  position: sticky !important;',
      '  top: 0 !important;',
      '  z-index: 3 !important;',
      '  padding: 6px 7px 4px !important;',
      '  background: var(--dsw-alias-menu-group-header-fill, var(--dsw-alias-bg-layer-3)) !important;',
      '  color: var(--dsw-alias-label-primary) !important;',
      '  font-size: 12px !important;',
      '  font-weight: 600 !important;',
      '  line-height: 16px !important;',
      '  white-space: nowrap;',
      '}',
      '',
      '[data-model-menu] [data-menu-group] > button[role="menuitemradio"] {',
      '  flex: 0 0 auto;',
      '}',
    ].join('\n')

    exports.name = 'dsh-workbuddy-model-client'
    exports.inject = []
    exports.apply = function apply(ctx) {
      ctx.effect(function () {
        if (typeof document === 'undefined') return function () {}
        var existing = document.getElementById(STYLE_ID)
        var style = document.createElement('style')
        style.id = STYLE_ID
        style.setAttribute('data-dsh-plugin', 'dsh-workbuddy-model')
        style.textContent = LAYOUT_CSS
        if (existing) existing.replaceWith(style)
        else document.head.appendChild(style)
        return function () { style.remove() }
      }, 'dsh-workbuddy-model: provider-column model menu')
    }

    return module.exports
  },
})
