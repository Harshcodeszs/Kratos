# Kratos Athleta (Gym Bai) frontend

Plain HTML, CSS and JavaScript (ES modules).

## Run
Open the folder in VS Code and start the **Live Server** extension on `index.html`. ES modules do not work from `file://`.

## Rules
- Colors, radii and fonts live only in `css/base/tokens.css`.
- Shared UI goes in `css/components/` and `js/components/`. Page-only styling goes in `css/pages/`.
- Pages never call `fetch` directly. They call `js/services/*`, which switch between mock data and the real API in `js/core/config.js`.
- Modals: put markup in a `<template id="...">` in the page, open it with `openModal(id)`.
- See `docs/SCREEN-MAP.md` for which design belongs to which page.
