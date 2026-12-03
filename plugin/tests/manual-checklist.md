# Manual verification checklist

This checklist is a list of work to perform, not a record of completed tests.
Leave boxes unchecked until the named person completes the step and adds a dated
result and artifact link in the release receipt. A checklist line makes only a
`level: manual` behavior eligible for coverage accounting; it does not mean the
behavior passed.

- [ ] VF-0008 — For each release-candidate exact ZIP, finish every outstanding manual item in `docs/1.3/release-checklist.md`; link the supporting release receipts before changing any release checkbox.

## Client and display checks to complete for a beta

- [ ] VF-0043 — On a touchscreen device, tap and scroll through a card row; confirm touch does not freeze Featured movement.
- [ ] VF-0045 — In a layout that keeps several page roots mounted, navigate away and back; confirm the home guard leaves one valid root.
- [ ] VF-0046 — In an RTL Jellyfin client, use both Featured controls and confirm their direction and target slide.
- [ ] VF-0048 — On Jellyfin 12.2, open a feed page and click Favorites once; confirm it reaches Favorites.
- [ ] VF-0049 — Open a native item dialog on a feed page and press Back; confirm the dialog closes before the route changes.
- [ ] VF-0052 — On a touchscreen laptop, tap and scroll through a card row; confirm hover behavior does not interfere.
- [ ] VF-0053 — Compare header behavior during playback and confirm it does not visibly disturb playback layout.

Additional client checks to schedule when the device is available:

- [ ] Exercise Jellyfin's Android app and Android TV client with the supported routes and remote/touch controls.
- [ ] Exercise Jellyfin Media Player on Windows and the Linux desktop app, including the Customize header action.
- [ ] Check phone safe-area insets and the 44-pixel touch targets on a physical Android device.
- [ ] Run browser/OS combinations unavailable in the automated rig and link the screenshots.

## Result record

For every completed item, record the date, app/server version, device or browser,
steps taken, observed result, and link to a screenshot or other receipt. Do not
check a box based only on source inspection or an automated unit test.
