# Mail

Choose **Adventure menu → Mail**, talk to Duey, or bind **Mail** in Key setting.

Choose **Write**, enter another character’s name in your world, then add a note of up to 160 characters, mesos, or a tradable item from your bag. Include all three if you like. Refresh the window if your bag has changed. Select **Review delivery**, verify the recipient and amounts, and confirm. Mail arrives immediately and works across channels, including offline recipients.

* **Inbox** holds incoming messages and gifts. Choose **Collect** to take the entire delivery, including its mesos. Copy a note first if you want to keep it. Collecting or returning removes the note. Notes without gifts have a **Delete** button.
* **Return** sends an unclaimed gift back once, as long as its sender still exists. Returned gifts go into the original sender's inbox. They cannot be returned a second time.
* **Pending** lists messages and gifts the recipient hasn't collected. Choose **Recall** to withdraw a message and take back its attachments. Whichever of collection and recall completes first wins. A recipient may have already read a recalled note.
* **Refresh** gets the current view. New deliveries also show a notice while online and a reminder at sign-in.

The game rejects mail while muted, trading, travelling, in a private instance or in another interaction. A muted character can still receive and collect mail. Pets, worn gear, cash items, expiring items and empty stacks cannot be sent. Rechargeable items travel as whole stacks. If the gift would overflow your bag or meso balance, it remains unclaimed.

Each player can receive 20 new messages and have 20 sent deliveries pending, including gifts returned to them. A sender may have four pending messages to any one recipient. Wait 1.5 seconds between send attempts. Collect or return all incoming gifts before deleting a character. Deleting the sender leaves unclaimed gifts with the recipient. Deleting a character discards its text-only inbox.

## Server saves

Back up the SQLite file before deploying. On first open, the server transactionally widens the v9 items table's ownership constraint to include parcels. This requires space to copy that table once. An attachment keeps its equipment attributes and item identity, except for splitting or merging stacks. The database enforces a unique location for every item. Use a pre-upgrade backup for rollback, since earlier servers do not know about parcels.
