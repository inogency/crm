import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { ActivityType, DealStage, db } from "@crm/db";
import { ActivitiesService } from "../src/activities/activities.service";
import { ActivityStampService } from "../src/crm/activity-stamp.service";

const suffix = process.env.TEST_RUN_ID ?? "deal-timeline-emails-spec";
const userId = `user-${suffix}`;
const domain = `timeline-${suffix}.test`;

const activities = new ActivitiesService(db, new ActivityStampService(db));

let companyId: string;
let dealId: string;
let siblingDealId: string;
let emptyDealId: string;

async function contact(name: string): Promise<string> {
	const row = await db.contact.create({
		data: {
			firstName: name,
			email: `${name.toLowerCase()}@${domain}`,
			companyId,
		},
		select: { id: true },
	});
	return row.id;
}

async function deal(name: string, contactIds: string[]): Promise<string> {
	const row = await db.deal.create({
		data: {
			name,
			companyId,
			ownerId: userId,
			stage: DealStage.DEMO_BOOKED,
			contacts: { create: contactIds.map((contactId) => ({ contactId })) },
		},
		select: { id: true },
	});
	return row.id;
}

async function email(subject: string, contactId: string, sentAt: Date) {
	await db.emailThread.create({
		data: {
			rootMessageId: `${subject}-${suffix}`,
			subject,
			companyId,
			contactId,
			firstMessageAt: sentAt,
			lastMessageAt: sentAt,
			messageCount: 1,
			activity: {
				create: {
					type: ActivityType.EMAIL,
					subject,
					occurredAt: sentAt,
					companyId,
					contactId,
					createdById: userId,
				},
			},
		},
	});
}

async function subjects(
	id: string,
	filter: "all" | "history" | "email" | "notes" = "all",
) {
	const page = await activities.timeline({ dealId: id, filter, limit: 30 });
	return page.entries.map((entry) => entry.subject);
}

beforeAll(async () => {
	await db.user.create({
		data: { id: userId, name: "Timeline Tester", email: `rep@${domain}` },
	});
	const company = await db.company.create({
		data: { name: `Timeline Co ${suffix}`, domain },
		select: { id: true },
	});
	companyId = company.id;

	const buyer = await contact("Buyer");
	const colleague = await contact("Colleague");
	dealId = await deal("With the buyer", [buyer]);
	siblingDealId = await deal("Also with the buyer", [buyer]);
	emptyDealId = await deal("Nobody attached", []);

	await email("Quote", buyer, new Date("2026-05-02T10:00:00Z"));
	await email("Invoice", buyer, new Date("2026-05-04T10:00:00Z"));
	await email("Unrelated", colleague, new Date("2026-05-03T10:00:00Z"));
	await db.activity.createMany({
		data: [
			{
				type: ActivityType.NOTE,
				subject: "Deal note",
				occurredAt: new Date("2026-05-03T10:00:00Z"),
				companyId,
				dealId,
				createdById: userId,
			},
			{
				type: ActivityType.NOTE,
				subject: "Contact note",
				occurredAt: new Date("2026-05-03T11:00:00Z"),
				companyId,
				contactId: buyer,
				createdById: userId,
			},
		],
	});
});

afterAll(async () => {
	await db.emailThread.deleteMany({ where: { companyId } });
	await db.activity.deleteMany({ where: { companyId } });
	await db.deal.deleteMany({ where: { companyId } });
	await db.contact.deleteMany({ where: { companyId } });
	await db.company.deleteMany({ where: { id: companyId } });
	await db.user.deleteMany({ where: { id: userId } });
});

describe("emails on a deal", () => {
	it("shows the emails of the deal's contacts among its own activity, newest first", async () => {
		expect(await subjects(dealId)).toEqual(["Invoice", "Deal note", "Quote"]);
		expect(await subjects(dealId, "history")).toEqual([
			"Invoice",
			"Deal note",
			"Quote",
		]);
	});

	it("shows them on every deal the contact is on", async () => {
		expect(await subjects(siblingDealId, "email")).toEqual([
			"Invoice",
			"Quote",
		]);
	});

	it("leaves a deal without contacts alone", async () => {
		expect(await subjects(emptyDealId)).toEqual([]);
	});

	it("counts what it shows", async () => {
		const counts = await activities.timelineCounts({ dealId });
		expect(counts).toMatchObject({ all: 3, email: 2, notes: 3 });
	});

	it("pages through both kinds without repeating a row", async () => {
		const first = await activities.timeline({
			dealId,
			filter: "all",
			limit: 2,
		});
		const second = await activities.timeline({
			dealId,
			filter: "all",
			limit: 2,
			cursor: first.nextCursor ?? undefined,
		});
		expect(
			[...first.entries, ...second.entries].map((entry) => entry.subject),
		).toEqual(["Invoice", "Deal note", "Quote"]);
	});
});
