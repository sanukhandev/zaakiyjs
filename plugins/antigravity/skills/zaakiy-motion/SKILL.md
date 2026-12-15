---
name: zaakiy-motion
description: Design native motion, gestures, spring transitions, microinteractions and reduced-motion behavior in ZaakiyJS.
license: MIT
---

# Motion intelligence

Use motion to communicate change, hierarchy and feedback. Call recommend_motion for a starting timing and easing. Prefer CSS transitions/keyframes for simple changes and native WAAPI where needed. For advanced behavior inspect actual @zaakiyjs/motion exports and types: animateElement, animateOwned, createSpring, createPresence, captureLayout, animateLayout, animateKeyedMoves, observeViewport, observeScrollProgress, createGestures are source snapshot names, not guaranteed in the installed version. Do not import framer-motion or assume React props such as initial/animate/exit.

Animate transforms and opacity, avoid forced layout, preserve stable DOM identity, cancel interrupted animation and dispose listeners/observers on owner unmount. Test rapidly reversed transitions, reduced motion, focus, pointer cancellation and keyboard alternatives. Never make essential information depend on animation. For exit/presence follow supported ownership contracts; do not change compiler ABI to create animation. Verify on real browsers; no invented performance claims.
