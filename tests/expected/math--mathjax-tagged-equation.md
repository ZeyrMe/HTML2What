```json
{
  "title": "Tagged Equation Test",
  "author": "",
  "site": "mathjax-tagged-equation",
  "published": ""
}
```

A tagged single equation produced by `\tag{}` is wrapped by MathJax in an `mtable` with a single `mlabeledtr`. It should stay on one horizontal line, not collapse into a vertical stack.

<div class="math-display">
\begin{aligned}
( \star ) a = b + c
\end{aligned}
</div>

A genuine multi-row aligned system uses several `mtr` rows and must be preserved as an aligned environment.

<div class="math-display">
\begin{aligned}x &amp; = &amp; y \\ u &amp; = &amp; v\end{aligned}
</div>