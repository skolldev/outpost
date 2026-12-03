# A sealed result type for deleting a User

`UserService.delete` returns `false` both when the last-Admin guard refuses and
when the row is already gone. `UserController.delete` then looks the User up
again to choose between 404 and 409.

We are not changing this.

## Why this is out of scope

The extra lookup only gives a wrong answer in a race: two Admins deleting the
same User at the same moment. The worst case is a 404 where a 409 would have
been more precise, on an admin-only screen, and the User ends up deleted (or
correctly protected) either way. The extra round trip is irrelevant at the rate
Users are deleted.

A `Deleted | NotFound | LastAdmin` result would be tidier, but it is a refactor
with no observable benefit to operators or users. If User management grows
more outcomes (deactivation, transfer of ownership), introduce a result type
then, as part of that work.

## Prior requests

- #240: "UserService.delete returns false for two different reasons, so the controller re-queries to tell them apart"
