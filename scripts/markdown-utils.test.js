describe("MarkdownUtils", () => {
  let MarkdownUtils;

  beforeAll(async () => {
    global.window = {};
    await import("../src/markdown-utils.js");
    MarkdownUtils = global.window.MarkdownUtils;
  });

  afterAll(() => {
    delete global.window;
  });

  test("removes completed and streaming think blocks", () => {
    expect(
      MarkdownUtils.stripThinkingContent(
        "<think>private reasoning</think>\n\nPublic answer"
      )
    ).toBe("Public answer");
    expect(
      MarkdownUtils.stripThinkingContent("<think>private reasoning")
    ).toBe("");
  });

  test("renders GitHub-style pipe tables", () => {
    const html = MarkdownUtils.convertMarkdownToHTML(
      "| Resource | Context |\n| --- | :---: |\n| **NOAA** | Forecast [P2] |"
    );

    expect(html).toContain('<table class="hn-markdown-table">');
    expect(html).toContain("<th class=\"hn-table-align-left\">Resource</th>");
    expect(html).toContain("<strong>NOAA</strong>");
    expect(html).toContain("Forecast [P2]");
  });

  test("keeps TeX, literal code and citation syntax separate during chat rendering", () => {
    const { text, literals } = MarkdownUtils.tokenizeChatLiterals(
      String.raw`\[ E_k=\frac{1}{2}mv^2 \]

正文 [P2]

\[ 3\times10^{12}\ \text{焦耳} \]` + " `x_i [P3]` $x_1$"
    );
    expect(literals.map(item => item.source.trim())).toEqual([
      String.raw`E_k=\frac{1}{2}mv^2`, String.raw`3\times10^{12}\ \text{焦耳}`,
      "x_i [P3]", "x_1"
    ]);
    expect(literals.map(item => item.isBlock)).toEqual([true, true, false, false]);
    expect(literals[2].isCode).toBe(true);
    expect(MarkdownUtils.tokenizeParagraphRefs(text).tokens).toEqual([["P2"]]);
    expect(MarkdownUtils.convertMarkdownToHTML(text)).not.toContain("<em>");
  });

  test("keeps unfinished streamed math literal until the delimiter arrives", () => {
    const start = String.raw`\[ x_i + y_j`;
    expect(MarkdownUtils.tokenizeChatLiterals(start).literals[0].incomplete).toBe(true);
    expect(MarkdownUtils.tokenizeChatLiterals(start + "\\]").literals[0].incomplete).toBe(false);
    expect(MarkdownUtils.tokenizeChatLiterals("$5 and $10").literals).toEqual([]);
  });

  test("does not italicize prose between subscripts or across paragraphs", () => {
    const html = MarkdownUtils.convertMarkdownToHTML("E_k and v_0\n\n_x\n\ny_\n\n_强调_ *a* **b**");
    expect(html).toContain("E_k and v_0");
    expect(html).toContain("_x</p><p>y_");
    expect(html).toContain("<em>强调</em> <em>a</em> <strong>b</strong>");
  });

  test("tokenizes screenshot references as clickable source refs", () => {
    const { text, tokens } = MarkdownUtils.tokenizeParagraphRefs(
      "The visible chart shows a spike [S1]."
    );
    const html = MarkdownUtils.restoreParagraphRefTokens(text, tokens);

    expect(html).toContain('class="hn-summary-ref"');
    expect(html).toContain('data-ref="S1"');
  });
});
