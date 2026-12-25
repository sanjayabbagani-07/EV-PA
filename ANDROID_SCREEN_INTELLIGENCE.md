# EV Android screen intelligence

This integration extends EV's existing `EVAccessibilityService`; it does not add a second accessibility service or a second agent.

## Explicit-request screen observation

- The service still subscribes to no accessibility events and does not retain a continuous feed of app content.
- Window roots are read only when EV receives an explicit visible-state, action, or verification request.
- `get_visible_state` returns the active app's bounded accessible labels, safe editable-field hints, element references, and up to eight bounded window summaries.
- Window summaries include package, type, active/focused state, bounds, a small list of safe labels, and an interactive-control count. `splitScreenDetected` is a best-effort indication when more than one application package is visible; it is not a guarantee that every OEM's split-screen implementation is exposed by Accessibility.
- Editable values, password nodes, and labels matching EV's sensitive-content filters are excluded.

## More reliable target references

Element references now retain the accessible role and resource ID (when supplied by the app), in addition to the visible label and bounds. Before acting on a reference, EV re-identifies the current node against those attributes and a bounded position tolerance. Ambiguous or moved targets are refused so the agent can read the screen again.

Snapshot freshness now compares a structural fingerprint of the active app and other visible application windows. A changed screen invalidates the old snapshot before an action is dispatched.

## Existing EV controls retained

- EV remains the only agent brain; the backend `AgentEngine` selects and sequences tools.
- The existing paired-device HTTPS channel remains the control path.
- The original EV overlay and `ev_logo` artwork remain in use.
- Existing sensitive-field filters, consequential-action confirmation, owner cancellation, and explicit Android permissions remain in force.
- No reference-project planner, UI, launcher, service, package ID, or separate microphone listener is installed.

## Validation boundary

Static source checks and backend tests can be run in this environment. A full Android build and OEM-specific split-screen / overlay behavior require Android SDK tooling and physical-device testing. Window summaries are awareness only; they do not claim that EV can directly address every non-active split-screen pane on every Android version.
