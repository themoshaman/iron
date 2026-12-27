# Queue dashboard

The IRON worker reads its routing key, samples the clock and a random ID, requests the submitted total over loopback HTTP and counts completed jobs in a SQLite database. A second IRON program handles the service side. The Node host grants those five operations. The SQLite adapter calls the C library through a synchronous row callback. Only a fixed read-only query is supported.

## Reproduce the incident

From the project root run **node iron.js incident -o run-01**. Use a fresh output directory. Two Node worker threads process an empty queue and an active queue together. The host stops the HTTP server and deletes the generated databases before replay. An empty queue traps in rate, while the control has three completed jobs out of four. Verification requires the candidate to keep the entire control output unchanged, including the recorded timestamp and random ID.

## Use your own local example

Prepare a trusted local directory holding three files.

| File | Content |
|---|---|
| queue | /local |
| total | Decimal submitted count in 0 through 31 |
| jobs.db | SQLite database with a jobs table and an integer completed column |

For a disposable example run these commands in a POSIX shell.

~~~sh
mkdir local-jobs
printf '/local\n' > local-jobs/queue
printf '10\n' > local-jobs/total
python3 -I apps/queue/sqlite.py seed local-jobs/jobs.db 9
node iron.js queue local-jobs -o queue-review
node iron.js replay --json queue-review/worker.irontrace
~~~

The result is an array of timestamp in milliseconds, sample ID, completed count, submitted count and integer percentage. The seeded example ends in 90. The inputs must represent the same reporting window. This small app does not reconcile inconsistent snapshots. The submitted and completed totals must each be at most 31 for this example. Set both to zero in a fresh dataset to test the failure path.

The app binds only to a temporary loopback port. Its request header correlates each service response with a caller. No authentication or production deployment is included. A service failure before a response can leave a partial recording. Replay the individual worker trace first.
