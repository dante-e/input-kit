# Input Kit

[Open Input Kit](https://dante-e.github.io/input-kit/) · [User guide](docs/guide.md) · [Development](docs/development.md)

Input Kit prepares logs, JSON responses, and code for an AI assistant. You can mask sensitive values and copy the result as one message.

[![Mask ORD-8841 in the service log and the API response. Combine repeated lines and copy the output.](docs/input-kit-demo.gif)](https://dante-e.github.io/input-kit/#example)

## Mask an order ID

1. Open the [payment example](https://dante-e.github.io/input-kit/#example).
2. In the **Output** pane, select `ORD-8841`.
3. Select **Repeats**.
4. Select **Copy output**.

The clipboard now contains the log and the JSON response in Markdown. Both use `ORDER_1` for the order ID and `EMAIL_1` for the email address. The text `[2 occurrences]` shows that the retry message occurred twice.

When the assistant answers, paste its reply into Input Kit. `ORDER_1` changes back to `ORD-8841`.

To find the path of a value in a JSON response, use [JSON Grid](https://github.com/dante-e/grid#find-a-payment-error).

## Data privacy

Your browser processes the inputs locally. For large inputs, the browser can load a worker script from the Input Kit site. Input Kit does not send your inputs to a server.

Check the output before you share it. **Clear** removes the inputs from the workspace. It does not erase the clipboard. Some data can remain in memory.

## License

Input Kit is licensed under the MIT License. See [LICENSE](LICENSE) for the full text.
