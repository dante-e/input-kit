# Input Kit

[Open Input Kit](https://dante-e.github.io/input-kit/) · [User guide](docs/guide.md) · [Development](docs/development.md)

Input Kit prepares logs, JSON responses, and code for an AI assistant. You can mask sensitive values, remove noise, and copy one clean message.

[![Load the payment example, mask ORD-8841, collapse repeated lines, and copy the output.](docs/input-kit-demo.gif)](https://dante-e.github.io/input-kit/)

## Prepare a payment error

1. Open [Input Kit](https://dante-e.github.io/input-kit/).
2. Select **Try example**.
3. Select `ORD-8841` in the **Output** pane.
4. Select **Repeats**.
5. Select **Copy output**.

The clipboard now contains both inputs in Markdown with `ORDER_1`, `EMAIL_1`, and `[2 occurrences]`. Neither section contains the original email address or order ID.

## Data privacy

Your browser processes all inputs locally. Zero network requests run after the page loads. **Clear** removes in-memory data, but it cannot erase your clipboard or freed RAM.
