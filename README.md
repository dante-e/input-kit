# Input Kit

[Open Input Kit](https://d-e.dev/input-kit/) · [User guide](docs/guide.md) · [Development](docs/development.md)

Input Kit prepares logs, JSON responses, and code for an AI assistant. You can mask sensitive values and copy the result as one message.

[![Input Kit masks CUST-8841 in the service log and the API response. Copy the output, then paste a reply to change CUSTOMER_1 back.](docs/input-kit-demo.gif)](https://d-e.dev/input-kit/#example)

## Mask a customer ID

1. Open the [payment example](https://d-e.dev/input-kit/#example).
2. Select **Repeats**.
3. Select **Copy output**.

The clipboard now contains the log and the JSON response in Markdown. Both use `CUSTOMER_1` for the customer ID and `EMAIL_1` for the email address. The text `[2 occurrences]` shows that the retry message occurred twice. To see a value again, select its label in the **Output** pane.

When the assistant answers, paste its reply into Input Kit. `CUSTOMER_1` changes back to `CUST-8841`.

To find the path of a value in a JSON response, use [JSON Grid](https://github.com/dante-e/json-grid#find-a-payment-error).

## How it finds values

Input Kit uses rules and a small model. The rules find values with a clear shape or field name, such as an email address or `DB_PASSWORD=`. The model reads the text around each remaining value. It can find values that no rule describes, such as an unfamiliar customer ID or a last name.

The model runs in your browser. It is about 125 KB and is part of the page, so it needs no account, API key, or separate download. It is experimental and makes mistakes. To see how it works or train it yourself, read [The model](docs/development.md#the-model).

## Data privacy

Your browser processes the inputs locally. The page loads a worker script from the Input Kit site when it opens, and can load it again after you clear a large input. Input Kit does not send your inputs to a server.

Check the output before you share it. **Clear** removes the inputs from the workspace. It does not erase the clipboard. Some data can remain in memory.

## License

Input Kit is licensed under the MIT License. See [LICENSE](LICENSE) for the full text.
