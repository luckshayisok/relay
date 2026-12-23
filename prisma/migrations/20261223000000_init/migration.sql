-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "destination_kind" AS ENUM ('http', 'simulated');

-- CreateEnum
CREATE TYPE "simulated_mode" AS ENUM ('success', 'fail', 'slow');

-- CreateEnum
CREATE TYPE "delivery_status" AS ENUM ('pending', 'delivering', 'delivered', 'failed', 'set_aside');

-- CreateEnum
CREATE TYPE "stop_reason" AS ENUM ('out_of_tries', 'rejected', 'blocked');

-- CreateEnum
CREATE TYPE "outcome" AS ENUM ('delivered', 'http_error', 'timeout', 'network_error', 'blocked', 'abandoned');

-- CreateEnum
CREATE TYPE "replay_scope" AS ENUM ('single', 'selection', 'incident', 'destination');

-- CreateTable
CREATE TABLE "event" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "source_event_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "headers" JSONB NOT NULL,
    "customer" TEXT,
    "reference" TEXT,
    "amount" TEXT,
    "currency" TEXT,
    "duplicates" INTEGER NOT NULL DEFAULT 0,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "destination" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "destination_kind" NOT NULL DEFAULT 'http',
    "url" TEXT,
    "subscriptions" TEXT[],
    "paused_at" TIMESTAMPTZ(3),
    "timeout_ms" INTEGER NOT NULL DEFAULT 10000,
    "max_attempts" INTEGER NOT NULL,
    "base_delay_sec" INTEGER NOT NULL,
    "max_delay_sec" INTEGER NOT NULL,
    "max_in_flight" INTEGER NOT NULL DEFAULT 5,
    "simulated_mode" "simulated_mode" NOT NULL DEFAULT 'success',
    "simulated_status" INTEGER NOT NULL DEFAULT 503,
    "simulated_delay_ms" INTEGER NOT NULL DEFAULT 3000,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "destination_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "destination_id" TEXT NOT NULL,
    "replay_id" TEXT,
    "incident_id" TEXT,
    "status" "delivery_status" NOT NULL DEFAULT 'pending',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) DEFAULT CURRENT_TIMESTAMP,
    "lease_until" TIMESTAMPTZ(3),
    "stop_reason" "stop_reason",
    "finished_at" TIMESTAMPTZ(3),
    "superseded_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "delivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attempt" (
    "id" TEXT NOT NULL,
    "delivery_id" TEXT NOT NULL,
    "destination_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "request_headers" JSONB,
    "outcome" "outcome",
    "response_status" INTEGER,
    "response_body" TEXT,
    "error_code" TEXT,
    "error_message" TEXT,
    "duration_ms" INTEGER,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "attempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "replay" (
    "id" TEXT NOT NULL,
    "scope" "replay_scope" NOT NULL,
    "requested_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "replay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incident" (
    "id" TEXT NOT NULL,
    "destination_id" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "last_failure_at" TIMESTAMPTZ(3) NOT NULL,
    "recovered_at" TIMESTAMPTZ(3),

    CONSTRAINT "incident_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simulated_receipt" (
    "id" TEXT NOT NULL,
    "destination_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL,
    "status" INTEGER NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "simulated_receipt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "event_received_at_id_idx" ON "event"("received_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "event_source_source_event_id_key" ON "event"("source", "source_event_id");

-- CreateIndex
CREATE UNIQUE INDEX "destination_name_key" ON "destination"("name");

-- CreateIndex
CREATE INDEX "delivery_event_id_idx" ON "delivery"("event_id");

-- CreateIndex
CREATE INDEX "delivery_due_idx" ON "delivery"("destination_id", "next_attempt_at") WHERE (status IN ('pending', 'delivering'));

-- CreateIndex
CREATE INDEX "delivery_failed_idx" ON "delivery"("destination_id") WHERE (status = 'failed' AND superseded_at IS NULL);

-- CreateIndex
CREATE INDEX "delivery_replay_id_idx" ON "delivery"("replay_id");

-- CreateIndex
CREATE INDEX "delivery_incident_id_idx" ON "delivery"("incident_id");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_current_key" ON "delivery"("event_id", "destination_id") WHERE (superseded_at IS NULL);

-- CreateIndex
CREATE INDEX "attempt_destination_id_started_at_idx" ON "attempt"("destination_id", "started_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "attempt_delivery_id_number_key" ON "attempt"("delivery_id", "number");

-- CreateIndex
CREATE INDEX "replay_created_at_idx" ON "replay"("created_at" DESC);

-- CreateIndex
CREATE INDEX "incident_destination_id_started_at_idx" ON "incident"("destination_id", "started_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "incident_open_key" ON "incident"("destination_id") WHERE (recovered_at IS NULL);

-- CreateIndex
CREATE INDEX "simulated_receipt_destination_id_received_at_idx" ON "simulated_receipt"("destination_id", "received_at" DESC);

-- CreateIndex
CREATE INDEX "simulated_receipt_event_id_idx" ON "simulated_receipt"("event_id");

-- AddForeignKey
ALTER TABLE "delivery" ADD CONSTRAINT "delivery_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery" ADD CONSTRAINT "delivery_destination_id_fkey" FOREIGN KEY ("destination_id") REFERENCES "destination"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery" ADD CONSTRAINT "delivery_replay_id_fkey" FOREIGN KEY ("replay_id") REFERENCES "replay"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery" ADD CONSTRAINT "delivery_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incident"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attempt" ADD CONSTRAINT "attempt_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "delivery"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attempt" ADD CONSTRAINT "attempt_destination_id_fkey" FOREIGN KEY ("destination_id") REFERENCES "destination"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident" ADD CONSTRAINT "incident_destination_id_fkey" FOREIGN KEY ("destination_id") REFERENCES "destination"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simulated_receipt" ADD CONSTRAINT "simulated_receipt_destination_id_fkey" FOREIGN KEY ("destination_id") REFERENCES "destination"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simulated_receipt" ADD CONSTRAINT "simulated_receipt_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

