# Perfume World – changes in this release

## Run
1. `cp .env.example .env` and fill in your values (rotate any credentials that were in the earlier ZIP).
2. `npm install`   (adds `sharp`)
3. `npm run create-admin` with `ADMIN_EMAIL`, `ADMIN_PASSWORD` (and optional `ADMIN_NAME`) set. It never deletes data.
4. `npm run dev`

## Bugs fixed
- `loginSchema`, `forgotPasswordSchema`, `resetPasswordSchema` were imported but never defined: customer login, forgot-password and reset-password always returned 500.
- Admin pages (dashboard, users, profile) crashed: `partials/sidebar` and `partials/topbar` did not exist.
- Logout used `GET /logout` (route only accepted POST). Now POST everywhere; a customer logout no longer signs out an admin using the same browser, and vice versa.
- Signup: an account whose OTP was never verified blocked its email forever. It can now sign up again (new OTP).
- Signup terms checkbox used the Zod 3 `errorMap` option (ignored by Zod 4).
- Public pages never showed the logged-in state (user was only loaded on protected routes); navbar cart/wishlist counts were hardcoded (3 and 2).
- Upload settings (1 file, 2 MB) and the "Only one image" error text were unusable for products; product uploads now have their own configuration.
- Duplicate unused model files (`User.js`, `Address.js`, `Otp.js`) removed; the active `*Model.js` files are untouched.
- Dashboard links to non-existent `/admin/orders` and `/admin/coupons/add`.
- Operator objects (`email[$ne]=x`) in login forms caused 500s.
- No CSRF protection: added (see below).

## New
- CSRF protection (session token; hidden input / `?_csrf=` for multipart / `X-CSRF-Token` for fetch). Injected at render time, so existing EJS forms did not need edits.
- Models: Category, Product (size variants), Cart, Wishlist, Review, Coupon.
- Admin: categories, products (multi-image, Cropper.js + sharp), coupons, sidebar/topbar partials.
- Storefront: `/shop` (search, filters, sorting, pagination in MongoDB), `/products/:id`, cart (guest session cart + DB cart + merge on login), wishlist, checkout validation.

## Orders (added later)
- `Order` model + `orderService`: Cash-on-Delivery placement with server-side totals, atomic cart claim, stock deduction, and exactly-once stock restore on full/individual cancellation and approved returns (works on standalone MongoDB via a compensated fallback as well as with transactions).
- Customer: order success page, My Orders (search, status filter, pagination), order details, full + individual cancellation, returns with a mandatory reason (min 10 chars) for delivered orders, downloadable PDF invoice (`utils/invoicePdf.js`).
- Admin: orders list (newest-first, search, status/payment filters, sorting, clear filters, server-side pagination), order details with status updates, returns page.
- Tests (isolated test DB, server must be running against it): `npm run test:orders` and `npm run test:dom-orders` (the latter needs `npm i --no-save jsdom`).

## Not done / limitations
- Online payments are placeholders; only Cash on Delivery can be placed.
- Home, Deals and Collections pages still contain static demo products (their product links go to /shop). Admin dashboard statistics and the user-management page are still static/client-side as before.
- Reviews are not tied to purchases (there are no orders).
- Cropping UI (Cropper.js from cdnjs) was not exercised in a real browser; server-side validation and resizing were tested.
- Transactions are used when MongoDB supports them (replica set / Atlas); the standalone fallback path is covered by `test:orders` against a local standalone MongoDB.
- Newsletter forms are not connected to anything (unchanged).
- Category names used by existing links: create categories named Men, Women, Arabic Oud, Gift Sets, Unisex so `/shop?category=men` etc. match.
