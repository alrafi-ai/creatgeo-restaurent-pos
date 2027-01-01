# CreatGeo Restaurent

An offline point of sale (POS) program for restaurants, for Windows.

![Order screen](docs/order.png)

## What it does

- **Orders:** dine in and parcel items in the same order, with sizes such as 8 inch and 12 inch
- **Products:** pictures, categories and a price for each size
- **Payment:** cash, mobile banking or card, with a discount in taka or percent
- **Invoices:** for 58 mm and 80 mm receipt printers, or saved as PDF
- **Customers:** name, phone, address and order history
- **Coupon cards:** a 16 digit number, the customer's name and an end date. A card works only when the number and name match
- **Your own shop:** change the name, phone and address in Settings, and the invoices, cards and menu change too

| Invoice | Coupon card |
|---|---|
| <img src="docs/invoice.png" width="260" alt="Invoice"> | <img src="docs/card.png" width="420" alt="Coupon card"> |

The names and numbers in the pictures are examples.

## Your data

Everything stays on your own computer. On the first start you choose the drive. Choose one that is not the Windows drive, so the data stays when Windows is installed again. A backup is made every day, on another drive when there is one.

## Run from the source code

You need [Node.js](https://nodejs.org) 22.12 or newer.

```
npm install
npm start
```

| Command | What it does |
|---|---|
| `npm test` | Checks the rules for orders, discounts, coupon cards and backup |
| `npm run test:ui` | Opens the program and uses it like a cashier, with temporary data |
| `npm run build` | Makes the Windows installer in `dist` |

Built with Electron and SQLite.

## Not tested yet

Printing has not been tested on a real receipt printer. Use **Settings > Test print** first.

## Contact

Imam Hasan Al Rafi

## License

Copyright © 2027 Imam Hasan Al Rafi. All rights reserved. You may look at the code here. Ask before you use, copy or sell it.
