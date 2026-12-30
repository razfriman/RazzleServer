# Trading Post records

Choose **Adventure menu → Trading Post**.

- **Sales** lists the latest 30 completed purchases in this world, without buyer or seller names. Select **Prices** beside a sale or open listing to see up to 30 sales of that particular item. Each row shows the total price and, for stacks, an approximate price per unit. Upgraded and unmodified equipment of the same type appear together. Select **All sales** to remove the filter.
- **Receipts** shows the last 30 Trading Post transactions for the current character, including the other party's name. Sellers can see net proceeds after commission and collect them in **My listings**. Cancellations, expired listings, private trades, personal stalls and mail do not appear here.
- **Rankings** shows up to 30 characters from this world by their last saved level. Choose a job family to narrow the list. Characters of equal level share a rank, with older characters first. Administrators, GM jobs and currently banned accounts are excluded.

Use **Refresh** to load the latest records. Opening rankings does not force online players to save.

## Existing worlds

The server records completed sales in SQLite in the same transaction as payment and transfer. Collecting the proceeds does not change the sale time. The server imports existing sales once on upgrade. Imported rows show **Updated** because older versions recorded collection time over sale time. Older versions recorded only the buyer's name. Historical buyers cannot access these receipts by name, since a different character might have taken the name later. The original seller can still see the receipt by character ID.
