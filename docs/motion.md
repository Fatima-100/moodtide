# MoodTide Motion Rules & Performance Budget (Task B32)

All animations in MoodTide follow five strict rules so the UI stays responsive at 50–60 fps on mid-range mobile phones:

1. **Durations between 150 ms and 300 ms:** micro-interactions (buttons, chips, modals) use `150–200 ms`; mood background gradients use `300 ms`.
2. **One consistent easing curve:** `cubic-bezier(0.22, 1, 0.36, 1)` (smooth ease-out, no bouncy springs that delay taps).
3. **Animate `transform` and `opacity` only:** never animate layout properties (`width`, `height`, `top`, `left`, `margin`) on scrolling lists or cards so the browser stays on the GPU compositor thread.
4. **No entrance animation on lists longer than 20 items:** Browse and playlist tables render rows immediately without staggered keyframe delays.
5. **Honour `prefers-reduced-motion`:** `src/index.css` disables non-essential transitions and animations automatically whenever the user's OS has reduced motion enabled.
