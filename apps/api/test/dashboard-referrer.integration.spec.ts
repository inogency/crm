import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { DealStage, db } from "@crm/db";
import { ConversionService } from "../src/currency/conversion.service";
import { DashboardService } from "../src/dashboard/dashboard.service";

const suffix = process.env.TEST_RUN_ID ?? "dashboard-referrer-spec";
const referrerId = `referrer-${suffix}`;
const sellerId = `seller-${suffix}`;
const outsiderId = `outsider-${suffix}`;
const domain = `referrer-${suffix}.test`;
const userIds = [referrerId, sellerId, outsiderId];

const dashboard = new DashboardService(db, new ConversionService(db));

let companyId: string;
let fieldId: string;
let createdField = false;
const optionIds: string[] = [];

async function option(label: string): Promise<string> {
	const row = await db.fieldOption.create({
		data: { fieldId, label, position: optionIds.length },
		select: { id: true },
	});
	optionIds.push(row.id);
	return row.id;
}

async function deal(input: {
	name: string;
	stage?: DealStage;
	ownerId?: string;
	optionId?: string;
	createdAt?: Date;
	closedAt?: Date;
}) {
	const { optionId, ownerId = sellerId, ...data } = input;
	await db.deal.create({
		data: {
			stage: DealStage.DEMO_BOOKED,
			...data,
			companyId,
			ownerId,
			...(optionId ? { fieldValues: { create: { fieldId, optionId } } } : {}),
		},
	});
}

beforeAll(async () => {
	await db.user.createMany({
		data: [
			{ id: referrerId, name: "Zyounes EL TEST" },
			{ id: sellerId, name: "Zmehdi TEST" },
			{ id: outsiderId, name: "Zyou TEST" },
		].map((user) => ({ ...user, email: `${user.id}@${domain}` })),
	});

	const company = await db.company.create({
		data: { name: `Referrer Co ${suffix}`, domain },
		select: { id: true },
	});
	companyId = company.id;

	const existing = await db.fieldDefinition.findUnique({
		where: { entity_key: { entity: "DEAL", key: "apporteur" } },
		select: { id: true },
	});
	createdField = !existing;
	const field =
		existing ??
		(await db.fieldDefinition.create({
			data: {
				entity: "DEAL",
				key: "apporteur",
				label: "Apporteur",
				type: "SELECT",
				position: 0,
			},
			select: { id: true },
		}));
	fieldId = field.id;

	const referrer = await option("Zyounes");
	const seller = await option("Zmehdi");
	const now = new Date();
	const longAgo = new Date(now.getFullYear() - 2, 0, 1);

	await deal({ name: "Referred, sold by someone else", optionId: referrer });
	await deal({ name: "Referred and owned by the seller", optionId: seller });
	await deal({ name: "No referrer" });
	await deal({
		name: "Referred and won",
		optionId: referrer,
		stage: DealStage.CLOSED_WON,
		closedAt: now,
	});
	await deal({
		name: "Won by someone else",
		optionId: seller,
		stage: DealStage.CLOSED_WON,
		closedAt: now,
	});
	await deal({
		name: "Referred and won long ago",
		optionId: referrer,
		stage: DealStage.CLOSED_WON,
		createdAt: longAgo,
		closedAt: longAgo,
	});
});

afterAll(async () => {
	await db.deal.deleteMany({ where: { companyId } });
	await db.company.deleteMany({ where: { domain } });
	await db.fieldOption.deleteMany({ where: { id: { in: optionIds } } });
	if (createdField) await db.fieldDefinition.delete({ where: { id: fieldId } });
	await db.user.deleteMany({ where: { id: { in: userIds } } });
});

async function mine(userId: string) {
	const summary = await dashboard.summary(userId, { scope: "me" });
	return {
		open: summary.pipeline.totalDeals,
		wonThisMonth: summary.wonThisMonth.count,
		biggestOpen: summary.biggestOpen.map((row) => row.name).sort(),
	};
}

describe("the « Moi » dashboard", () => {
	it("counts the deals a person brought in, even when someone else sells them", async () => {
		expect(await mine(referrerId)).toEqual({
			open: 1,
			wonThisMonth: 1,
			biggestOpen: ["Referred, sold by someone else"],
		});
	});

	it("counts every deal the seller owns once", async () => {
		expect(await mine(sellerId)).toMatchObject({ open: 3, wonThisMonth: 2 });
	});

	it("does not match a name that only starts the same way", async () => {
		expect(await mine(outsiderId)).toEqual({
			open: 0,
			wonThisMonth: 0,
			biggestOpen: [],
		});
	});
});
