# PlanCraft

**A free planning tool that runs in your browser:** storyboards, mood boards, visualisation diagrams, annotated concept designs and mind maps.

Open it: **https://jconnolly84.github.io/plancraft/**

Nothing to install, no account, and nothing is uploaded. Your pictures stay on your own computer.

## What you can make

- **Storyboards:** 4, 6 or 9 frames a page, laid out like the exam board's own template: a frame for each sketch with an empty notes box under it, where pupils write the shot number, timing and their own notes.
- **Mood boards:** picture frames, a colour palette with colour codes, font samples and keywords.
- **Visualisation diagrams:** your design in the middle with labelled annotations around it.
- **Concept designs:** take a photo of a sketch on paper, upload it, and annotate it. A label is joined to a dot, and you drag the dot onto the part you mean. *Make my sketch clearer* whitens the paper and darkens the lines.
- **Mind maps:** press Tab to add a branch and Enter to add an idea next to it. *Tidy the map* spreads it out evenly.
- **Anything else:** text, sticky notes, numbered markers with a key, shapes, arrows, and lines that stay joined when you move things.

## Saving and exporting

- **Save** downloads a `.plancraft` file with everything in it, pictures too. Open it again with *New / open*.
- A recovery copy is kept in the browser in case it crashes.
- **Export** the page as a PNG or JPG, every page as a zip, or a PDF of all pages to print.

## For developers

Vite, TypeScript, [Fabric.js](https://fabricjs.com), [jsPDF](https://github.com/parallax/jsPDF) and [JSZip](https://stuk.github.io/jszip/).

```
npm install
npm run dev
npm run build
```

Pushing to `main` deploys to GitHub Pages.

Made for [iMedia Genius](https://imediagenius.co.uk/tools/index.html). MIT licence. The fonts in `public/school-fonts` keep their own licences (mostly the SIL Open Font Licence).
