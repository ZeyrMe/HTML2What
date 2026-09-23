```json
{
  "title": "Centraliser",
  "author": "",
  "site": "katex-centraliser",
  "published": ""
}
```

Time taken by KaTeX to render formulæ: 8 ms [PDF version](https://katex-centraliser/centraliser.pdf)

#### Theorem

*If <span class="math-inline">g</span> is an element of <span class="math-inline">G=S_n</span> then <span class="math-inline">C_G(g)=\langle g\rangle</span> if and only if the cycles of <span class="math-inline">g</span> are of unequal coprime lengths.  
Alternatively, <span class="math-inline">C_G(g)=\langle g\rangle</span> if and only if <span class="math-inline">g</span> has cycles of coprime length with at most one 1-cycle.*  
  
*Proof.* Since powers of <span class="math-inline">g</span> centralise <span class="math-inline">g</span> it follows that <span class="math-inline">\langle g\rangle\subseteq C_G(g)</span> so

<div class="math-display">
\begin{aligned} C_G(g)=\langle g\rangle\iff \lvert\langle g\rangle\rvert=\lvert C_G(g)\rvert\iff\lvert g\rvert=\lvert C_G(g)\rvert \end{aligned}
</div>

(1) Let <span class="math-inline">G</span> act on itself by conjugation. Then <span class="math-inline">xgx^{-1} = x\iff xg=gx</span> so

<div class="math-display">
\begin{aligned} \text{Stab}(g)=C_G(g) \end{aligned}
</div>

(2)

<div class="math-display">
\begin{aligned} \lvert \text{Orb}(g)\rvert&amp;=\text{\small the number of distinct conjugates of g}\\ &amp;=\text{\small the number of permutations with the same cycle structure as }g \end{aligned}
</div>

Let <span class="math-inline">a</span> be the product of the lengths of the cycles of <span class="math-inline">g</span>  
Let <span class="math-inline">b</span> be the number of cycles of equal length.  
Let <span class="math-inline">l</span> be the least common multiple of the lengths of the cycles, <span class="math-inline">\lvert g\rvert=l\leq a</span>.  
  
Then the number of permutations with the same cycle structure as <span class="math-inline">g</span> is

<div class="math-display">
\begin{aligned} \frac{n!}{ab}=\frac{\lvert G\rvert}{ab} \end{aligned}
</div>

Hence

<div class="math-display">
\begin{aligned} \lvert \text{Orb}(g)\rvert=\frac{\lvert G\rvert}{ab} \end{aligned}
</div>

(3) By the Orbit-Stabiliser theorem, <span class="math-inline">\lvert \text{Orb}(g)\rvert\times\lvert \text{Stab}(g)\rvert=\lvert G\rvert</span> so by (3)

<div class="math-display">
\begin{aligned} \lvert \text{Stab}(g)\rvert=\frac{\lvert G\rvert}{\lvert \text{Orb}(g)\rvert}=\frac{\lvert G\rvert}{\lvert G\rvert/ab}=ab\geq\lvert g\rvert b\geq\lvert g\rvert=l \end{aligned}
</div>

and it follows that

<div class="math-display">
\begin{aligned} \lvert \text{Stab}(g)\rvert=\lvert g \rvert\iff a = l \text{ and } b = 1 \end{aligned}
</div>

(4) But

<div class="math-display">
\begin{aligned} a=l\iff g\text{ has coprime cycle lengths}\\ b=1 \iff g \text{ has unequal cycle lengths} \end{aligned}
</div>

(5) (6) The result now follows from (1), (2), (4), (5) and (6).

<div class="math-display">
C_G(g)=\langle g\rangle\iff\lvert \text{Stab}(g)\rvert=\lvert g \rvert\iff\text{the cycles of g are of unequal coprime lengths}
</div>

Cycles of coprime length will have unequal lengths unless they are 1-cycles. Hence we may replace *unequal* by *at most one 1-cycle*. <span class="math-inline">\blacksquare</span>