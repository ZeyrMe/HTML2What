```json
{
  "title": "arXiv Equation Tables",
  "author": "",
  "site": "141-arxiv-equation-tables",
  "published": ""
}
```

## Scaled Dot-Product Attention

We call the attention function on a set of queries simultaneously.

<div class="math-display">
\mathrm{Attention}(Q,K,V)=\mathrm{softmax}(\frac{QK^{T}}{\sqrt{d_{k}}})V
</div>

The two most commonly used attention functions are additive attention and dot-product attention.

<div class="math-display">
\mathrm{MultiHead}(Q,K,V)=\mathrm{Concat}(\mathrm{head}_{1},...,\mathrm{head}_{h})W^{O}
</div>