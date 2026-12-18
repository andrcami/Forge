# Scope — relay

**Date:** 2026-12-10
**Size class:** tool

## Problem

Webhooks are lost when an internal consumer is down, and nobody can replay them.

## Users

Two internal services receive webhooks. The platform team (three engineers) operates the service.

## Today's alternative

Each consumer receives webhooks directly. A missed webhook is lost.

## Core flows

1. Receive a webhook, verify its signature, store it. Acceptance: a request with a wrong signature gets 401 and nothing is stored.
2. Deliver each stored webhook to every consumer with retries. Acceptance: a consumer that was down for ten minutes still receives it.

## First release

| Flow | v1 | Later |
|---|---|---|
| Receive and store | ✓ | |
| Deliver with retries | ✓ | |
| Replay by id | | ✓ |

Receive and deliver are the smallest slice that stops webhooks from being lost.

## Riskiest assumptions

| Assumption | If wrong | How v1 finds out |
|---|---|---|
| Consumers ignore a repeated webhook id | Duplicate effects downstream | Deliver the same id twice in staging and watch both consumers |

## Non-goals

- No scope creep.
- Keep it simple.
- Nothing fancy.

## Surfaces

An HTTP API only. No UI.
