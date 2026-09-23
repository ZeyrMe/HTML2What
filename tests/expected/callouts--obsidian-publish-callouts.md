```json
{
  "title": "Callouts",
  "author": "",
  "site": "Example Help",
  "published": ""
}
```

To create a callout, add `[!info]` to the first line of a blockquote.

```markdown
> [!info] A callout title
> Here is the callout **body** content.
```

> **Info**
>
> Here is the callout **body** content.

### Foldable callouts

A minus sign collapses the callout.

```markdown
> [!faq]- Is this foldable?
> Yes, the content is hidden when collapsed.
```

> **Faq**
>
> Yes, the content is hidden when collapsed.

### Supported types

Each type has a different color and icon.

> **Note**
>
> ```markdown
> > [!note]
> > Lorem ipsum dolor sit amet
> ```

---

> **Abstract**
>
> ```markdown
> > [!abstract]
> > Lorem ipsum dolor sit amet
> ```

Aliases: `summary`, `tldr`

---

> **Tip**
>
> ```markdown
> > [!tip]
> > Lorem ipsum dolor sit amet
> ```

Aliases: `hint`, `important`