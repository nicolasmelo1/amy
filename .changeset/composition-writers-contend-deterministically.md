---
---

The two concurrent composition writers now reach the publish step together before either writes, so the falsifier that ignores the lock fails the proof on a cold or loaded runner instead of surviving on boot timing.
