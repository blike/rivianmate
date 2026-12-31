---
title: TeslaMate
description: Show Teslas logged by TeslaMate alongside your Rivian.
---

# TeslaMate

Also have a Tesla logged by [TeslaMate](https://github.com/teslamate-org/teslamate)? Add its
database and its cars join the vehicle menu, on the same dashboard, drives, trips, charging, history
and health pages. Drives and charging sessions update live while they happen.

## Connect it

1. Make TeslaMate's PostgreSQL reachable from the RivianMate container, either by putting both on
   the same Docker network or by publishing TeslaMate's PostgreSQL port on your LAN. Don't publish
   it to the internet.
2. In RivianMate, go to **Settings → General → Accounts** and add TeslaMate.
3. Enter the database's connection URL:

   ```text
   postgres://teslamate:password@192.168.1.10:5432/teslamate
   ```

The URL is stored encrypted with your `APP_SECRET`.

## What RivianMate does with it

RivianMate only reads from TeslaMate. It opens a read-only session, copies nothing into its own
database, and never writes to TeslaMate's.

## What's different for Tesla vehicles

- TeslaMate doesn't log some things Rivian reports, such as locks, doors, the charge limit and
  pending software updates. Those parts of the pages are left out.
- Notifications only cover Rivian vehicles.
- The [RivianMate API](./api.md) leaves out TeslaMate vehicles.
