/** Composed documents: every construct the editor treats in its own way, in every place it can stand in. */
export const PRESERVATION_EXAMPLES: Record<string, string> = {
  'drawn blocks': `# Incident report

Errors grew [1], as the queue [2] shows.

\`\`\`inline-vis title="Errors by hour"
<div id="chart">
  <script>draw([1, 2])</script>
</div>
\`\`\`

- Payment gate
  \`\`\`mermaid
  graph LR
    gate --> queue
  \`\`\`
- Mail queue

  \`\`\`report
  {"title": "Mail"}
  \`\`\`

- Reports

> The chart in a quote:
>
> \`\`\`inline-vis
> <p>quoted</p>
> \`\`\`
>
> - An item in the quote
>   \`\`\`mermaid
>   graph TD
>   \`\`\`

\\[
E = mc^2
\\]

<details>
<summary>Raw</summary>
</details>

Last paragraph.
`,
  formulas: `The model costs $5 to $10 a run, or $0.5 for \\(n \\le 3\\) runs.

Let $x_1 * y_1 * z$ be the load and \\(a_{i}\\) the share; the total is $$\\sum a_i$$ here.

$$
a = b
+ c
- d
$$

1. An item with $x$ and a price of $7.
2. An item with a formula of its own:

   $$
   \\frac{1}{2}
   $$

3. The last item.

| Name | Formula | Price |
|---|---|--:|
| Load | $x_1$ | $5 |
| Share | \\(a_i\\) | $12.50 |

\\[ \\int_0^1 f(x) \\, dx \\]

Text \`$code$\` and [a link](https://example.test/?q=$a$b) after.
`,
  'brackets and marks': `See [1], [2] and [^note]; a list [a, b], a task-like [ ] and a [named] one.

Escaped: 2\\*3\\*4, \\[plain\\] and snake_case_name with a_b.

[^note]: The footnote text.

\\[
x
\\]

A [link](https://example.test/docs) and an ![image](https://example.test/a.png "Title") and <b>raw</b> text.
Second line of the same paragraph
and the third.

- [ ] Open task
- [x] Done task
  - Nested **bold** and *italic* and ~~gone~~
- [ ] Last task

***

Hard break\\
after it.
`,
  tables: `|Hour|Errors|Note|
|:--|--:|:-:|
|14:00|70|a \\| b|
| 15:00 | 12 | \`x\` |
|16:00|3||

| A | B |
| --- | --- |
| one | two |
| three | four |
`,
  lists: `* First
* Second
  1. Inner one
  2. Inner two
     - Deeper
* Third

-   Wide one
-   Wide two
-   Wide three

+ Loose one

+ Loose two

+ Loose three

3) Three
4) Four

:::note
A block the reading view shows as text.
:::
`,
};

/** Forms the library does not keep in an edited block: the text reads the same, more lines than the edited one change. */
export const FORM_LOSS_EXAMPLES: Record<string, string> = {
  'losses of form': `Underlined heading
==================

A [reference][docs] in a paragraph.

- One

- Two
- Three

* An item

  Its heading
  ---

  Its text

[docs]: https://example.test/docs
`,
};
