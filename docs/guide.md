# Input Kit User Guide

[Open Input Kit](https://d-e.dev/input-kit/) · [Project overview](../README.md)

Input Kit prepares logs, JSON responses, and code for an AI assistant. All processing runs locally in your browser.

## Quick start

1. Paste your first input. Press `Ctrl+V` (or `Cmd+V` on macOS) or click **Paste**. Click **Try example** to load synthetic sample data.
2. Add more inputs if needed. Click **+** on the Input pane to add a blank tab. Click **Files** (or drag and drop UTF-8 text files) to add files.
3. Drag tabs left or right to reorder inputs.
4. Review the Output pane. Input Kit masks what looks sensitive and highlights the labels in lavender. Values that need your decision stay visible in gold.
   - Click a masked label to keep the original value. A message names the value that is now visible. Click **Undo** in it to mask the value again.
   - Click a suggested or kept value to mask it across all inputs.
5. Select text in the Input pane and click **Mask** to mask every occurrence of that text.
6. Toggle cleanup options as needed (**Repeats**, **ANSI**, **Compact**, or **Filters**).
7. When you have two or more inputs, select **MD** (Markdown) or **TXT** (Plain text).
8. Click **Copy output** to copy the complete output text. If suggested values are still visible, the button shows how many, for example **Copy · 4 unreviewed**. It still copies in one click. A repeated value counts once. Mask or keep a value to remove it from the count.

## Masking rules

Input Kit uses local rules and a small model. Both run in your browser. They check input text, decoded JSON strings, and input names.

- **Rules** find values with a clear shape or field name, such as `DB_PASSWORD=`.
- **The model** looks at everything the rules did not match, such as an unfamiliar customer ID or a person's name. It makes mistakes. When it masks a harmless value, click the label to show the value again.
- Input Kit masks first and does not ask, because you can [restore a reply](#restore-a-reply). It asks when a mask is likely to be wrong, or when the model is unsure.
- When you mask a suggested value, Input Kit masks every copy of it, including copies that the model did not notice.
- In code and Markdown, the model only suggests values. It often mistakes ordinary names there, and a mask could break the code.
- Both read logs without their ANSI color codes, so a color in the middle of a line does not hide a value.
- To turn off the model, add `?ml=0` to the address.

| Default action | Examples |
|---|---|
| Mask automatically | Authorization headers, credentials, passwords in URLs and commands, private key blocks, API keys, email addresses, card numbers, Social Security numbers, labeled Social Insurance numbers, certificate serial numbers, MAC addresses, sensitive JSON and XML fields (such as `password` and `access_token`), IPv4 and IPv6 addresses, user directories, hostnames, phone numbers, structured identifiers (such as `CUST-8841`), values that the model finds |
| Suggest for review | Copies of a short or common password (such as `admin`), values that the model finds in code or Markdown, values that the model is unsure about |
| Keep | Order IDs and cart IDs, timestamps, HTTP status codes, addresses of this machine (such as `127.0.0.1`), quantities, prices, error codes, line numbers, version numbers |

### Labels and custom rules

- Each masked value gets one label (for example, `EMAIL_1` or `CUSTOMER_1`).
- The same value gets the same label across all inputs and headings.
- Assigned labels stay linked to their values until you click **Clear** or close the tab.
- Reordering or editing inputs does not change existing labels.
- Email addresses use lowercase comparison. Secrets and custom literals use exact case-sensitive comparison.
- Input Kit skips labels that already appear in your input text (for example, if `EMAIL_1` exists in the input, the first masked email becomes `EMAIL_2`).
- Click the summary count in the bottom bar to rename any masked label (for example, change `VALUE_1` to `PORT_1`).
- Click **+ Rule** to add a custom literal value or field name. Regular expressions are not required.
- Overlapping masks cover their full combined range, including chains of overlaps. A user rule takes priority for the label, followed by credentials and email addresses, then other values. Ties favor longer matches, then earlier positions. Keep removes that match from coverage. Other masks still protect any shared characters.
- A password without quotes ends at the first space. If a password contains spaces, check the text after its label.
- When no rule matches, Input Kit displays **No matches found**. It does not display an "all safe" indicator. Always check the output before you share it.

## Restore a reply

The reply from your AI assistant contains labels such as `CUSTOMER_1`. Input Kit can change them back to your values.

1. Copy the output and send it to the assistant.
2. Copy the reply.
3. Return to the same Input Kit tab. Press `Ctrl+V` (or `Cmd+V`) outside a text field, or click **Paste reply** in the bottom bar. On a phone, **Paste reply** is in the **More** menu.
4. Click **Copy** to copy the reply with your values.

- After you copy an output, Input Kit treats pasted text that contains its labels as a reply. If the text is a new input, click **Add as input**.
- Labels must match exactly. `CUSTOMER_10` and `customer_1` are not `CUSTOMER_1`.
- A label keeps its value after you rename it or remove its input. If you give two values the same label, Input Kit does not restore that label.
- The values stay in the memory of this tab. After you click **Clear**, reload the page, or close the tab, Input Kit cannot restore them.
- The restored text contains your real values. Do not send it back to the assistant.

## Cleanup order

Input Kit applies changes in this fixed order:

1. **ANSI removal (on by default).** Removes ANSI color and control escape codes from logs and plain text. It does not execute terminal commands.
2. **Optional line filters.** Open **Filters** in the bottom bar to remove `DEBUG`/`TRACE` lines or remove leading timestamps.
3. **Optional repeat collapse.** Compares consecutive lines before masking. Identical lines collapse into one line with `  [N occurrences]` added. Lines with different timestamps, request IDs, or error details stay separate.
4. **Masking.** Replaces matched spans with session labels.
5. **Optional JSON compacting.** Removes whitespace outside JSON strings. It keeps large integers, duplicate keys, escape sequences, and decimal notation unchanged.

## JSON behavior

Input Kit parses valid JSON with an RFC 8259 scanner that records exact source positions. It does not call `JSON.parse` followed by `JSON.stringify`.

- Decoded strings and nested arrays are checked for sensitive values.
- Masked JSON numbers and booleans are wrapped in quotes so the output stays valid JSON. The summary popover marks these entries with **JSON type**.
- If text looks like JSON but fails validation, Input Kit treats it as plain text and shows a warning banner.

## Multiple inputs and files

- A single input outputs its text with no extra heading or code fence.
- In **MD** mode, each input gets a `## <name>` heading and a code fence longer than any fence inside that input.
- In **TXT** mode, each input gets a `=== <name> ===` heading with no code fence.
- File import keeps only the filename (basename) and removes directory paths.
- Input names use the same masking rules as input content.
- Binary files and invalid UTF-8 files are skipped and reported.
- Files such as `.env`, `.pem`, `.key`, and `id_rsa` show a warning notice.

## Long lines

Long lines wrap in both panes, and line numbers follow the original lines. Wrapping never changes the copied text. To scroll sideways instead, click **More**, then **Wrap long lines**.

## Large inputs and final check

After Input Kit builds the output, it scans the final text (including headings) for remaining secrets. It ignores its own generated labels. It separates values you chose to keep from unresolved matches.

For text larger than **256 KiB**, the Input and Output panes show a bounded preview to keep the interface responsive. Input Kit keeps the full text in memory. **Copy output** copies the complete output text. While processing runs, **Copy output** is disabled.

## Privacy

- Your browser processes the inputs locally. Input Kit does not send them to a server.
- For large inputs, the browser can load a worker script from the Input Kit site.
- It uses no analytics, no remote logs, no external fonts, and no model downloads.
- Input text is never stored in URLs, `localStorage`, `sessionStorage`, cookies, IndexedDB, or console logs.
- Production builds enforce this Content Security Policy: `default-src 'self'; connect-src 'none'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'`.
- All input text renders as plain text. Hostile HTML, terminal sequences, and Markdown fences do not execute.

### Limitations of Clear

Click **More**, then **Clear** to reset the workspace. Clear removes all inputs, matches, undo history, label maps, replies, and notices. It also stops and resets the background worker.

Clear cannot do these actions:

- It cannot erase text already copied to your operating system clipboard.
- It cannot guarantee physical erasure of freed RAM managed by the browser or operating system.

If you handled sensitive credentials, clear your clipboard or close this tab when you finish.

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+V` / `Cmd+V` | Paste normally inside an editor or text field. Outside editable fields, fill an empty workspace, add a new input, or open a reply. |
| `Escape` | Close the reply, user guide, More menu, or open popover. |
| `Ctrl+Z` / `Cmd+Z` | Undo text edits inside the input editor. Use **Undo** in the bottom bar to undo workspace actions. |
| `Ctrl+C` / `Cmd+C` | Copy selected text normally. |
