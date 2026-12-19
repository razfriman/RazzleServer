# Replacement art and sound

Files here replace the client's art and sound in the browser game. Name each one
after the asset's path in the client archive, for example:

- `Mob/0100100.img/stand/0.png` for the Snail's first standing frame
- `Item/Consume/0200.img/02000000/info/icon.png` for the Red Potion icon
- `Sound/UI.img/BtMouseClick.mp3` for the click sound

Images can be PNG, WebP, AVIF or SVG at any resolution; the game draws them in
the original's box. Sounds can be MP3, OGG or WAV. `manifest.json` holds the
choices and notes made in the admin portal's Assets section.

The portal's work lists give each asset's size, origin, frame timing and file name.
