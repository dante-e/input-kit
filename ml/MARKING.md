# How to mark log examples

Mark what the text shows, not what Input Kit finds today. Mark every copy of a value.

**Hide, `«value»`.** Someone could use it to find a person or get into a system:

- Names, usernames, email addresses, phone numbers, street addresses, birth dates and ID numbers of people
- Usernames that look like a person, such as `mhalvorsen`, also inside a path or a domain (`C:\Users\«mhalvorsen»`, `CORP\«mhalvorsen»`)
- IP addresses, public and private
- Passwords, keys, tokens, cookies and license keys that work
- Names of personal devices, such as `Noras-Air`, when they contain a person's name

**Either is fine, `⟦value⟧`.** Hiding it does little harm, and so does showing it:

- Names of servers, containers and computers without a person's name
- Accounts that are not one person: `root`, `admin`, `SYSTEM`, `svc-backup`, `kubernetes-admin`
- IDs without meaning on their own: GUIDs, tenants, organizations, groups, sessions, traces, requests, security identifiers, MAC addresses, serial numbers
- Names of customers' companies, cities and countries
- Names of public authors of software

**Leave readable, no mark.** Hiding it makes the log harder to use:

- Order and cart IDs
- Times, counts, sizes, ports, versions, status codes, error codes and process numbers
- Names of products, packages, classes, functions, files, tables, columns, topics, rules and settings
- Hashes of files, and public vulnerability IDs
- `127.0.0.1`, `0.0.0.0`, `localhost`, and domains of well-known vendors
- Placeholders without a value: `unknown`, `null`, `-`, `N/A`

Mark the smallest complete value. Leave quotes, brackets and field names outside the mark.
