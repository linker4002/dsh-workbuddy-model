/**
 * Browser half of dsh-workbuddy-model — menu layout and gated-model guard.
 *
 * The plugin advertises two providers: `workbuddy-account` ("WorkBuddy", CN)
 * and `workbuddy-ai` ("WorkBuddy AI", international). DSH's model menu stacks
 * provider groups vertically; this stylesheet lays the groups out as
 * side-by-side columns so provider headings run horizontally and each
 * provider's model ids list vertically underneath, scrolling independently.
 *
 * Models marked unavailable for the current account (they carry the quiet
 * badge) stay visible in the list so users can see what an upgrade offers,
 * but their rows are dimmed and disabled: pointer clicks, keyboard
 * activation and the search field's Enter/Tab settlement are all blocked, and
 * the native `disabled` attribute keeps arrow-key navigation from landing on
 * them. `resolveModel`/`stream` on the host enforce the same rule.
 *
 * Everything is scoped to structural hooks the model menu already exposes
 * (`[data-model-menu]`, `[role="menu"]`, `[data-menu-group]`, option buttons
 * with provider/model data attributes and quiet tone badges), so it never
 * depends on hashed CSS-module class names. All styles, observers and
 * listeners are removed again when the plugin is disabled.
 */
window.__ModuleLoader__.load({
  id: 'dsh-workbuddy-model',
  factory: function (require) {
    var module = { exports: {} }
    var exports = module.exports

    var STYLE_ID = 'dsh-workbuddy-model-menu-layout'
    var UNAVAILABLE_ATTR = 'data-workbuddy-unavailable'
    var OPTION_SELECTOR = 'button[role="menuitemradio"], button[role="option"]'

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
      '',
      '/* Models unavailable for this account: listed but dimmed and unselectable. */',
      'button[role="menuitemradio"][' + UNAVAILABLE_ATTR + '],',
      'button[role="option"][' + UNAVAILABLE_ATTR + '] {',
      '  color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)) !important;',
      '  opacity: 0.72 !important;',
      '  cursor: not-allowed !important;',
      '}',
      '',
      'button[role="menuitemradio"][' + UNAVAILABLE_ATTR + ']:hover,',
      'button[role="menuitemradio"][' + UNAVAILABLE_ATTR + ']:focus,',
      'button[role="menuitemradio"][' + UNAVAILABLE_ATTR + '][data-highlighted],',
      'button[role="option"][' + UNAVAILABLE_ATTR + ']:hover,',
      'button[role="option"][' + UNAVAILABLE_ATTR + ']:focus {',
      '  background: transparent !important;',
      '}',
    ].join('\n')

    function isUnavailable(button) {
      if (!button || typeof button.getAttribute !== 'function') return false
      var role = button.getAttribute('role')
      if (role !== 'menuitemradio' && role !== 'option') return false
      return button.querySelector('[data-provider-id][data-model-id]') !== null
        && button.querySelector('[data-tone="quiet"]') !== null
    }

    // Mark gated rows disabled so DSH's own keyboard navigation and focus
    // handling skip them. Re-applied whenever React re-renders the list.
    function markUnavailable() {
      if (typeof document === 'undefined') return
      var buttons = document.querySelectorAll(OPTION_SELECTOR)
      for (var i = 0; i < buttons.length; i++) {
        var button = buttons[i]
        if (!isUnavailable(button)) continue
        if (!button.hasAttribute(UNAVAILABLE_ATTR)) button.setAttribute(UNAVAILABLE_ATTR, '')
        if (button.disabled !== true) {
          // Disabling the focused row would drop focus and dismiss the menu
          // (e.g. a session saved with a gated model). Hand focus to search.
          if (document.activeElement === button) {
            var root = button.closest('[data-model-menu]')
            if (!root) {
              var menu = button.closest('[role="menu"]')
              root = menu && menu.parentElement ? menu.parentElement : menu
            }
            var search = root ? root.querySelector('input') : null
            if (search && typeof search.focus === 'function') search.focus()
          }
          button.disabled = true
        }
        if (button.getAttribute('aria-disabled') !== 'true') button.setAttribute('aria-disabled', 'true')
      }
    }

    function unavailableButtonFrom(target) {
      if (!target || typeof target.closest !== 'function') return null
      var button = target.closest(OPTION_SELECTOR)
      if (!button || !isUnavailable(button)) return null
      return button
    }

    function blockClick(event) {
      if (!unavailableButtonFrom(event.target)) return
      event.preventDefault()
      event.stopPropagation()
      if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
    }

    function blockKey(event) {
      if (event.key !== 'Enter' && event.key !== 'Tab') return
      if (event.isComposing) return
      var target = event.target
      if (!target || typeof target.closest !== 'function' || target.closest('input') === null) return
      var menu = target.closest('[role="menu"], [data-model-menu]')
      if (!menu) return
      // Search mode settles the highlighted model on Enter/Tab even when the
      // row button is disabled, so block it when that highlight is gated.
      var highlighted = menu.querySelector('[data-highlighted]')
      if (!highlighted || !isUnavailable(highlighted.closest(OPTION_SELECTOR))) return
      event.preventDefault()
      event.stopPropagation()
      if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
    }

    function installGuard() {
      if (typeof document === 'undefined') return function () {}
      markUnavailable()
      var scheduled = false
      function schedule() {
        if (scheduled) return
        scheduled = true
        var run = function () { scheduled = false; markUnavailable() }
        if (typeof queueMicrotask === 'function') queueMicrotask(run)
        else Promise.resolve().then(run)
      }
      var observer = null
      if (typeof MutationObserver === 'function') {
        observer = new MutationObserver(function (records) {
          for (var i = 0; i < records.length; i++) {
            var record = records[i]
            if (record.type === 'attributes') {
              if (record.attributeName === 'disabled') { schedule(); return }
              continue
            }
            if (record.type !== 'childList') continue
            var nodes = record.addedNodes || []
            for (var j = 0; j < nodes.length; j++) {
              var node = nodes[j]
              if (node.nodeType !== 1) continue
              if ((typeof node.matches === 'function'
                  && (node.matches(OPTION_SELECTOR) || node.matches('[data-tone="quiet"]')))
                || (typeof node.querySelector === 'function'
                  && node.querySelector(OPTION_SELECTOR + ', [data-tone="quiet"]') !== null)) {
                schedule()
                return
              }
            }
          }
        })
        observer.observe(document.documentElement || document, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['disabled'],
        })
      }
      document.addEventListener('click', blockClick, true)
      document.addEventListener('keydown', blockKey, true)
      return function () {
        if (observer) observer.disconnect()
        document.removeEventListener('click', blockClick, true)
        document.removeEventListener('keydown', blockKey, true)
      }
    }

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
        var guard = installGuard()
        return function () {
          style.remove()
          guard()
        }
      }, 'dsh-workbuddy-model: provider-column model menu')
    }

    return module.exports
  },
})
