# Scope — relay

**Date:** 2026-11-02
**Size class:** tool

## Problem

Webhooks from our providers arrive at whichever internal service a team wired
them to. When that service is down the delivery is lost, and nobody can tell
which events arrived.

## Users

The platform team, who run relay, and the internal services that consume the
events. The platform team comes first when their needs conflict.

## Today's alternative

Each service receives its own webhooks and loses them during deploys.

## Core flows

1. **Receive a webhook.** A provider posts an event; relay verifies the
   signature, stores the event, and answers 202. Check: a signed post is stored;
   a badly signed one gets 401 and is not stored.
2. **Deliver with retries.** Relay posts each stored event to every consumer and
   retries with backoff until the consumer accepts it. Check: a consumer that is
   down for a minute still receives the event once it is back.
3. **Update a consumer profile.** A consumer sends its API token and changes its
   own name or contact address. Check: the change is saved; a request with a
   wrong token gets 401 and changes nothing.

## First release

| Flow | v1 | Later |
|---|---|---|
| Receive a webhook | ✓ | |
| Deliver with retries | ✓ | |
| Update a consumer profile | ✓ | |
| Replay an event by id | | ✓ |

Receiving and delivering is the smallest slice that stops events being lost.

## Riskiest assumptions

| Assumption | If wrong | How v1 finds out |
|---|---|---|
| One SQLite file keeps up with peak webhook volume | Writes fail under load | SQLITE_BUSY errors in the logs |

## Non-goals

| Non-goal | Why |
|---|---|
| A multi-tenant admin dashboard | relay serves one team. Operators read the SQLite file and the logs; there are no tenants and no admin UI. |
| Transforming payloads | Consumers get the bytes the provider sent. |

## Success criteria

No webhook is lost during a consumer deploy for a month.

## Surfaces

API only.

## Brand and feel

None: no surface has UI.

## Constraints

- **Budget:** one small VM
- **Team:** two platform engineers, fluent in Go
- **Deadline:** none
- **Compliance / regulated data:** none
- **Systems that must be integrated:** the providers' webhooks; internal consumers over HTTP
