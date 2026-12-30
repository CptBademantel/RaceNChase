# Themes

You pick a theme under "Settings" in the header bar, where every theme shows a small preview. It is saved with your account and comes along to every device you log in on. Guests keep theirs in their browser. There are twelve, each with its own moving background. The backgrounds stand still when the system asks for reduced motion.

To add a theme, copy a block in `client/themes.css` and give it a new name, add a scene with that name to `client/scenes.css`, and add the name to the list in `client/theme.ts`. The pictures in the scenes are in `client/scenes/`. The tests check that the colors are readable and that scenes only move in ways that are cheap to draw. Other settings go into the list in `client/header.ts`.
