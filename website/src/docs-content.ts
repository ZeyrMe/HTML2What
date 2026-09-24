export const docsContent = `
		<h2 id="installation">Installation</h2>

		<pre><code class="language-bash">npm install defuddle</code></pre>

		<p>For Node.js use, install a DOM implementation:</p>

		<pre><code class="language-bash">npm install defuddle linkedom</code></pre>

		<p>Or <a href="https://github.com/jsdom/jsdom">JSDOM</a>:</p>

		<pre><code class="language-bash">npm install defuddle jsdom</code></pre>

		<p>To use the CLI globally, install with <code>-g</code>, or use <code>npx</code> to run without installing globally:</p>

<pre><code class="language-bash"># Install globally
npm install -g defuddle

# Or use npx
npx defuddle parse https://example.com/article</code></pre>

		<h2 id="browser">Browser use</h2>

		<p>The public API is <code>read</code> plus <code>exportDocument</code>. In the browser, import <code>read</code> from <code>defuddle/browser</code>, pass the input document, and check the returned <code>ReadResult</code> status:</p>

<pre><code class="language-javascript">import { read } from 'defuddle/browser';

const result = await read(document, { diagnostics: true });

if (result.status === 'success') {
  // ValidatedDocumentProfile: metadata claims + normalized content tree
  console.log(result.profile.metadata.claims);
  console.log(result.diagnostics);
} else {
  // Structured failure: { status, error: { code, message }, issues }
  console.error(result.error.code, result.error.message);
}</code></pre>

		<h2 id="node">Node.js use</h2>

		<p>Use the root entry (<code>defuddle</code>, also available as <code>defuddle/node</code> for explicitness). It accepts an HTML string and injects a DOM parser port:</p>

<pre><code class="language-javascript">import { read, exportDocument } from 'defuddle';
import { parseHTML } from 'linkedom';

const result = await read(htmlString, {
  url: 'https://example.com/article',
  parseHtml: (input) => parseHTML(input).document,
});

if (result.status === 'success') {
  const exported = exportDocument(result.profile, {
    format: 'gfm',
    options: { common: { baseUrl: 'https://example.com/article' } },
  });
  if (exported.status !== 'failure') {
    console.log(exported.output); // markdown string
    console.log(exported.status); // 'success' or 'lossy'
  }
}</code></pre>

		<p>Or with JSDOM:</p>

<pre><code class="language-javascript">import { JSDOM } from 'jsdom';
import { read } from 'defuddle/node';

const dom = new JSDOM(htmlString, { url: 'https://example.com/article' });
const result = await read(dom.window.document, {
  url: 'https://example.com/article',
});</code></pre>

		<p><strong>Note:</strong> For <code>defuddle/node</code> to import properly, your <code>package.json</code> must have <code>"type": "module"</code>.</p>


		<h2 id="cli">CLI use</h2>

		<p>Defuddle includes a CLI for parsing web pages from the terminal. You can run it with <code>npx</code> or install it globally with <code>npm install -g defuddle</code>.</p>

<pre><code class="language-bash"># Parse a local HTML file
npx defuddle parse page.html

# Parse a URL
npx defuddle parse https://example.com/article

# Output as markdown
npx defuddle parse page.html --markdown

# Output as JSON with metadata
npx defuddle parse page.html --json

# Extract a specific property
npx defuddle parse page.html --property title

# Save output to a file
npx defuddle parse page.html --output result.html</code></pre>

		<h3>CLI options</h3>

		<table>
			<thead>
				<tr><th>Option</th><th>Alias</th><th>Description</th></tr>
			</thead>
			<tbody>
				<tr><td><code>--output &lt;file&gt;</code></td><td><code>-o</code></td><td>Write output to a file instead of stdout</td></tr>
				<tr><td><code>--markdown</code></td><td><code>-m</code></td><td>Convert content to markdown</td></tr>
				<tr><td><code>--md</code></td><td></td><td>Alias for <code>--markdown</code></td></tr>
				<tr><td><code>--json</code></td><td><code>-j</code></td><td>Output as JSON with metadata and content</td></tr>
				<tr><td><code>--property &lt;name&gt;</code></td><td><code>-p</code></td><td>Extract a specific property</td></tr>
				<tr><td><code>--debug</code></td><td></td><td>Enable debug mode</td></tr>
			</tbody>
		</table>

		<h3>Using templates</h3>

		<p>Use <a href="https://knap.md/cli#from-defuddle">Knap</a> to format extracted content and metadata with a Markdown template. Pipe Defuddle's JSON output into Knap:</p>

<pre><code class="language-bash">npx defuddle parse https://example.com/article --markdown --json \\
  | npx knap render template.md --data - --output note.md</code></pre>

		<p>Your <code>template.md</code> can reference Defuddle properties such as <code>{{ title }}</code> and <code>{{ content }}</code>. See the <a href="https://knap.md/cli#from-defuddle">Knap CLI docs</a> for a complete example.</p>

		<h2 id="api">API use</h2>

		<p>Use the hosted API to extract a web page without installing Defuddle. Append the page URL to <code>https://defuddle.md/</code>:</p>

<pre><code class="language-bash">curl https://defuddle.md/stephango.com</code></pre>

		<p>The response is Markdown with YAML frontmatter containing page metadata. You can include the target URL's <code>https://</code> prefix and path, for example <code>https://defuddle.md/https://stephango.com/saw</code>.</p>

		<p>To return clean HTML instead, add <code>/html/</code> before the target URL:</p>

<pre><code class="language-bash">curl https://defuddle.md/html/stephango.com</code></pre>

		<p>For additional requests, buy a request block and pass your API key in the <code>Authorization</code> header. See <a href="/pricing">pricing</a> for request blocks, usage checks, and top-ups.</p>

<pre><code class="language-bash">curl -H "Authorization: Bearer YOUR_KEY" https://defuddle.md/stephango.com</code></pre>

		<h2 id="options">Read options</h2>

		<p>Options are passed to <code>read</code> as its second argument:</p>

		<table>
			<thead>
				<tr><th>Option</th><th>Type</th><th>Default</th><th>Description</th></tr>
			</thead>
			<tbody>
				<tr><td><code>url</code></td><td>string</td><td></td><td>Effective page URL used for URL resolution and extractor matching</td></tr>
				<tr><td><code>useAsync</code></td><td>boolean</td><td>true</td><td>Allow the source adapter to perform asynchronous fallback work</td></tr>
				<tr><td><code>diagnostics</code></td><td>boolean</td><td>false</td><td>Include aggregated pipeline diagnostics in the success result</td></tr>
				<tr><td><code>parseHtml</code></td><td>function</td><td></td><td>Injected string→Document port; the engine never touches a host global</td></tr>
			</tbody>
		</table>

		<h2 id="response">Result contracts</h2>

		<p><code>read</code> returns a frozen <code>ReadResult</code> discriminated on <code>status</code>:</p>

		<table>
			<thead>
				<tr><th>Status</th><th>Properties</th><th>Description</th></tr>
			</thead>
			<tbody>
				<tr><td><code>success</code></td><td><code>profile</code>, <code>diagnostics</code></td><td>A <code>ValidatedDocumentProfile</code> (metadata claims plus the normalized content tree) and read diagnostics</td></tr>
				<tr><td><code>failure</code></td><td><code>error</code>, <code>issues</code></td><td>A structured error (<code>code</code>, <code>message</code>) and queryable issues; no profile is produced</td></tr>
			</tbody>
		</table>

		<p><code>exportDocument</code> returns an <code>ExportResult</code>: <code>success</code> or <code>lossy</code> (both with <code>output</code>; lossy additionally reports degradations), or <code>failure</code> with structured issues and no output:</p>

<pre><code class="language-javascript">import { exportDocument } from 'defuddle';

const exported = exportDocument(profile, {
  format: 'commonmark', // or 'gfm' | 'html'
  options: { common: { baseUrl, includeFrontmatter, failurePolicy } },
});

if (exported.status === 'failure') {
  console.error(exported.issues);
} else {
  console.log(exported.output);
}</code></pre>

		<p>Historical note: the legacy <code>Defuddle</code> class, its options object, and its flat response (<code>content</code>, <code>wordCount</code>, <code>metaTags</code>, …) were removed by this hard fork; they are no longer part of the public API.</p>

		<h2 id="bundles">Bundles</h2>

		<p>The package exposes four entry points:</p>

		<table>
			<thead>
				<tr><th>Entry</th><th>Import</th><th>Description</th></tr>
			</thead>
			<tbody>
				<tr><td>Root</td><td><code>defuddle</code></td><td>Node usage: <code>read</code>, <code>exportDocument</code>, rule loading. Accepts an injected DOM parser port.</td></tr>
				<tr><td>Browser</td><td><code>defuddle/browser</code></td><td>Browser usage of <code>read</code> and <code>exportDocument</code> without Node dependencies.</td></tr>
				<tr><td>Node</td><td><code>defuddle/node</code></td><td>Explicit Node entry, same surface as the root.</td></tr>
				<tr><td>Hard fork</td><td><code>defuddle/hardfork</code></td><td>Hard-fork-specific surface.</td></tr>
			</tbody>
		</table>

		<h2 id="standardization">HTML standardization</h2>

		<p>Defuddle standardizes HTML elements to provide a consistent input for downstream tools like Markdown converters.</p>

		<h3>Headings</h3>
		<ul>
			<li>The first H1 or H2 is removed if it matches the title.</li>
			<li>H1s are converted to H2s.</li>
			<li>Anchor links in headings are removed.</li>
		</ul>

		<h3>Code blocks</h3>
		<p>Code blocks are standardized. Line numbers and syntax highlighting are removed, but the language is retained.</p>
<pre><code class="language-html">&lt;pre&gt;
  &lt;code data-lang="js" class="language-js"&gt;
    // code
  &lt;/code&gt;
&lt;/pre&gt;</code></pre>

		<h3>Footnotes</h3>
		<p>Inline references and footnotes are converted to a standard format using <code>sup</code>, <code>a</code>, and an ordered list with <code>class="footnote"</code>.</p>

		<h3>Math</h3>
		<p>Math elements, including MathJax and KaTeX, are converted to standard MathML with a <code>data-latex</code> attribute containing the original LaTeX source.</p>

		<h3>Callouts</h3>
		<p>Callout and alert elements from various sources are standardized to the <a href="https://help.obsidian.md/Editing+and+formatting/Callouts">Obsidian callout format</a>. When converting to Markdown, these become Obsidian-style callouts.</p>
		<p>Supported sources:</p>
		<ul>
			<li>GitHub markdown alerts (<code>div.markdown-alert</code>)</li>
			<li>Obsidian callouts (<code>div.callout[data-callout]</code>)</li>
			<li>Callout asides (<code>aside.callout-*</code>)</li>
			<li>Bootstrap alerts (<code>div.alert.alert-*</code>)</li>
		</ul>
<pre><code class="language-html">&lt;div data-callout="info" class="callout"&gt;
  &lt;div class="callout-title"&gt;
    &lt;div class="callout-title-inner"&gt;Info&lt;/div&gt;
  &lt;/div&gt;
  &lt;div class="callout-content"&gt;
    &lt;p&gt;This is an informational callout.&lt;/p&gt;
  &lt;/div&gt;
&lt;/div&gt;</code></pre>

		<h2 id="debugging">Debugging</h2>

		<p>Pass <code>diagnostics: true</code> to <code>read</code> to get aggregated pipeline diagnostics in the success result. Each diagnostic is a structured issue with a stable code — there is no legacy debug field:</p>

<pre><code class="language-javascript">const result = await read(document, { diagnostics: true });

if (result.status === 'success') {
  for (const diagnostic of result.diagnostics) {
    console.log(diagnostic);
  }
} else {
  // Structured failure with stable codes and messages
  console.error(result.error.code, result.error.message, result.issues);
}</code></pre>

		<p>Exports can degrade recoverably; request a strict policy to fail instead:</p>

<pre><code class="language-javascript">const exported = exportDocument(profile, {
  format: 'gfm',
  options: { common: { failurePolicy: 'fail' } },
});</code></pre>

`;
