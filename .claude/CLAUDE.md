# Working on Spindley

This repository is public. Never commit private addresses, host names, emails, keys or passwords.

## App Roadmap

The app shows `frontend/public/system/roadmap.yaml` to its users. Update it on every branch that changes something they notice:

- Add new features under `items` and fixes under `bugfixes`, below today's date. Describe what changes for the user, not the code.
- If there is a GitHub issue for the change, link it with its number:

```yaml
      - feature: "**Star messages** to save them for later."
        completed: true
        time: "20:43"
        issue: 50
```

- Remove an item from `wishlist` or `bugs` when it is done.
- Write `Closes #50` in the pull request, so that merging it closes the issue.

## Before a pull request

Run the tests listed under Development in `README.md`. `python deploy/package.py` builds what is sent to the server and refuses files that are not on its list.
