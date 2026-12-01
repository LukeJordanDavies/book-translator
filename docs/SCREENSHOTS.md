# Screenshots for the GitHub README

Screenshots are intentionally **not included** in this documentation package. Capture them from the **real running app**, with a disposable test book, to keep the README accurate.

## Suggested screenshots

| Screenshot | What to show | Suggested filename |
|---|---|---|
| Library | Imported test books and upload controls | `docs/images/library.png` |
| Translate | Settings, job progress and chapter selection | `docs/images/translation-progress.png` |
| Review | Side-by-side original/translated passages, without identifying data | `docs/images/review.png` |
| Quality / Export | Readiness or validation result | `docs/images/export.png` |

## Before capturing

- Use a fictional/public-domain test text, **not** a private manuscript or a copyrighted book page you cannot redistribute.
- Hide API keys, personal folder paths, local account identifiers and private metadata.
- Crop browser chrome if it contains identifying information.
- Keep screenshots consistent in width, readable at GitHub's default viewing size, and free of debug overlays.
- For accessibility, add a concise descriptive `alt` text to every image.

After creating `docs/images/`, insert images into the main README, for example:

```markdown
![Translation progress view showing chapter completion and job status](docs/images/translation-progress.png)
```

Do not add this reference before the screenshot exists, as it will create a broken image in GitHub.
