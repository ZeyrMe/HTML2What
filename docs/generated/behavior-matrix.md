# Behavior Matrix

Generated from the registered behavior descriptors. Stable column order, sorted by behavior id.

| Behavior ID | Profile Kind | Input Evidence | Allowed Fields | HTML Elements | AST Roles | Fallback | Fixtures |
| --- | --- | --- | --- | --- | --- | --- | --- |
| behavior.blockquote.default | blockquote | element:blockquote | children | blockquote | blockContainer | plain-text | tests/fixtures/general--cp4space-jordan-algebra.html |
| behavior.break.default | break | element:br | location | br | inlineLeaf | plain-text | tests/fixtures/elements--br-between-blocks.html |
| behavior.callout.default | callout | class:callout, element:aside | calloutKind, children, fold, title | aside, blockquote | blockContainer | plain-text | tests/fixtures/callouts--obsidian-publish-callouts.html |
| behavior.codeBlock.default | codeBlock | element:pre | language, value | pre | blockLeaf | plain-text | tests/fixtures/code-blocks--chroma-linenums.html |
| behavior.codeInline.default | codeInline | element:code | value | code | inlineLeaf | plain-text | tests/fixtures/issues--168-links-inside-inline-code.html |
| behavior.delete.default | delete | element:del | children | del, s | inlineContainer | plain-text | tests/fixtures/general--scp-wiki.wikidot.com-scp-9935.html |
| behavior.document.default | document | element:body, element:article | children | article, body, main | rootContainer | plain-text | tests/fixtures/general--stephango.com-buy-wisely.html |
| behavior.emphasis.default | emphasis | element:em | children | em, i | inlineContainer | plain-text | tests/fixtures/general--wikipedia.html |
| behavior.figure.default | figure | element:figure | caption, children | figcaption, figure | blockContainer | html-passthrough | tests/fixtures/elements--figure-content-wrapper.html |
| behavior.footnoteRef.default | footnoteRef | element:sup, footnoteMarker | reference | sup | inlineLeaf | plain-text | tests/fixtures/footnotes--hr-sup-numbered.html |
| behavior.heading.default | heading | element:h1-h6, ariaRoleHeading | children, level | h1, h2, h3, h4, h5, h6 | blockContainer | plain-text | tests/fixtures/headings--fragment-url-not-permalink.html |
| behavior.image.default | image | element:img | alt, src, title | img | inlineLeaf | plain-text | tests/fixtures/elements--lazy-image.html |
| behavior.link.default | link | element:a | children, href, targetId, title | a | inlineContainer | plain-text | tests/fixtures/elements--javascript-links.html |
| behavior.list.default | list | element:ol, element:ul | items, ordered, start | ol, ul | blockContainer, list | plain-text | tests/fixtures/content-patterns--heading-introduced-list.html |
| behavior.listItem.default | listItem | childOfList | checked, children | li | blockContainer, listItem | plain-text | tests/fixtures/footnotes--aside-ol-start.html |
| behavior.mathBlock.default | mathBlock | displayMath, element:math | value | math | blockLeaf | plain-text | tests/fixtures/math--katex.html |
| behavior.mathInline.default | mathInline | element:math, inlineMath | value | math | inlineLeaf | plain-text | tests/fixtures/math--katex-data-math.html |
| behavior.media.default | media | element:video | controls, mediaKind, poster, sources | video, source | blockLeaf | plain-text | tests/fixtures/elements--embedded-videos.html |
| behavior.paragraph.default | paragraph | element:p | children | p | blockContainer | plain-text | tests/fixtures/issues--263-buttons-in-paragraphs.html |
| behavior.strong.default | strong | element:strong | children | b, strong | inlineContainer | plain-text | tests/fixtures/general--wikipedia-ipa-pronunciation.html |
| behavior.subscript.default | subscript | element:sub | children | sub | inlineContainer | plain-text | tests/fixtures/footnotes--maggieappleton.com-xanadu-patterns.html |
| behavior.superscript.default | superscript | element:sup | children | sup | inlineContainer | plain-text | tests/fixtures/issues--144-arxiv-footnote-marks.html |
| behavior.table.default | table | element:table | caption, rows | table | blockContainer, tabular | html-passthrough | tests/fixtures/elements--data-table.html |
| behavior.text.default | text | textRun | value | text-node | inlineLeaf | plain-text | tests/fixtures/issues--218-footnote-wrapper-text-lost.html |
| behavior.thematicBreak.default | thematicBreak | element:hr | location | hr | blockLeaf | plain-text | tests/fixtures/issues--114-leading-hr.html |
| behavior.unknownBlock.default | unknownBlock | downgrade:unsupported-element | children, reason | unknown-blocks | blockContainer, degradation | html-passthrough | tests/fixtures/issues--span-with-block-children-and-schema.html |
| behavior.unknownInline.default | unknownInline | downgrade:unsupported-inline | children, reason | span, unknown-inline | degradation, inlineContainer | html-passthrough | tests/fixtures/elements--farsi-zwnj.html |
