```json
{
  "title": "Small equation images",
  "author": "",
  "site": "small-equation-image",
  "published": ""
}
```

You can obtain all the elementary functions from just the function

<div class="math-display">
\operatorname{fn}(x,y) = \exp(x) - \log(y)
</div>

and the constant 1. The following equations show how to bootstrap addition and subtraction.

<div class="math-display">
\begin{align*} \exp(z) &amp;\mapsto \operatorname{fn}(z,1) \\ \log(z) &amp;\mapsto \operatorname{fn}(1,\exp(\operatorname{fn}(1,z))) \end{align*}
</div>

See the paper for more details.