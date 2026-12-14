-- Compiled with roblox-ts v2.3.0
--[[
	*
	 * Economy constants, carried over from the browser build unchanged.
	 *
	 * One object rather than forty exported numbers: a designer tuning the game opens
	 * this file, changes a value, and the change is visible in one diff. The browser
	 * build learned this the hard way — its balance values were inline literals
	 * scattered through the systems for two phases, which is how a button caption
	 * ended up saying 60 while the engine charged 70.
	 *
	 * Every field is documented where it is read, not here; this file is the value.
	 
]]
--[[
	*
	 * Realm economy: income, upkeep and recovery.
	 *
	 * These numbers set the size of the game. A realm's daily income from a province is
	 * small — the design target is that taxing your whole starting realm pays for roughly
	 * one army, so that a second army requires conquest or a bigger treasury. When income
	 * was accidentally omitted entirely, every realm in a thirty-year test went bankrupt
	 * while fielding armies it could not pay for.
	 
]]
--[[
	*
	 * Siege pacing.
	 *
	 * The design target is that a fully invested city falls in about a season (90
	 * days) and a castle in about two (180), while a village falls almost at once.
	 * Those numbers come from the campaign's intended tempo: a realm should be able to
	 * take one fortress per year of war, not one per month, or the map is decided in a
	 * single reign.
	 
]]
local ECONOMY = {
	buildingCostBase = 90,
	buildingCostExponent = 1.4,
	capBase = 55,
	capPerDevelopment = 4,
	capPerFertility = 14,
	capPerIrrigation = 6,
	capPerRoads = 2,
	capPerMarket = 2,
	capMin = 40,
	capMax = 100,
	popBase = 700,
	popPerFertility = 2400,
	popPerDevelopment = 0.12,
	popPerIrrigation = 0.1,
	popKindCity = 3,
	popKindCastle = 1.5,
	popKindVillage = 1,
	popKindNone = 0.35,
	taxFractionAuto = 0.07,
	taxFractionManual = 0.25,
	taxPoolDrainMul = 0.9,
	heatPerAuto = 6,
	heatPerManual = 35,
	heatDailyCooling = 1.2,
	heatYieldDivisor = 40,
	manualUnrest = 3,
	manualLoyaltyLoss = 1,
	yieldDevMul = 0.15,
	yieldMarketMul = 0.12,
	yieldPopDivisor = 1200,
	yieldScalar = 1.1,
	yieldGovernorBonus = 1.08,
	regenBase = 0.4,
	regenPerFertility = 0.7,
	regenPerDevelopment = 0.06,
	regenPerIrrigation = 0.12,
	regenPerRoads = 0.08,
	regenPerTrade = 0.04,
	regenDivideDays = 5,
	regenPeaceMul = 1.15,
	regenWarMul = 0.7,
	regenOccupiedMul = 0.25,
	heatDailyDecay = 1.2,
	devastationDailyDecay = 0.15,
	peaceDevastationDecay = 0.2,
	peaceUnrestDecay = 0.35,
	peaceProsperityBonus = 0.15,
	peaceManpowerRegen = 0.004,
	peaceRecoveryDays = 365,
	tradeFlowDailyDecay = 0.99,
	popDrift = 0.0015,
	popDevastationLoss = 0.4,
	popMin = 50,
	manpowerPerPop = 0.03,
	manpowerReplenishRate = 0.07,
	bankruptStabilityLoss = 4,
	bankruptMoraleLoss = 0.05,
	bankruptGoldFloor = -600,
	scoreProvinceBase = 10,
	scorePerCity = 40,
	scorePerCastle = 15,
	scorePerDevelopment = 1.5,
	scorePrestigeWeight = 0.5,
	scoreGoldDivisor = 150,
	scoreTroopsDivisor = 400,
	scorePerBattleWon = 3,
	govMinProsperity = 55,
	govMinGold = 250,
	govChance = 0.2,
	baliffCost = 50,
	giftCost = 100,
	roadCost = 60,
	bridgeCost = 70,
	migrateCost = 80,
	taxCaravanIntervalDays = 90,
	taxCaravanMinLoad = 25,
	taxCaravanSpeed = 26,
	taxCaravanExpediteMul = 1.6,
	taxCaravanEscortBonus = 0.5,
	divanRecruitSize = 100,
	divanRecruitMinIncome = 40,
	divanRecruitMaxTroopShare = 0.85,
	supplyDrainPerDay = 0.085,
	supplyRecoverPerDay = 0.18,
	starvationAttritionPerDay = 0.035,
	starvationMoralePerDay = 0.05,
}
local REALM_ECONOMY = {
	taxPerProsperity = 0.016,
	developmentIncome = 0.22,
	corruptionShare = 0.55,
	upkeepPerMan = 0.009,
	bankruptcyRecovery = 0.1,
	stabilityRecovery = 0.06,
	stabilityWarDrain = 0.04,
	courtSpendingShare = 0.04,
}
local SIEGE = {
	garrisonShare = 0.035,
	progressBase = 0.016,
	castleWallMul = 2.2,
	cityWallMul = 1.5,
	supplyDrainBase = 0.012,
	maxDays = 400,
	sackDevastation = 18,
	sackProsperityMul = 0.72,
	takeDevastation = 8,
	takeProsperityMul = 0.9,
}
return {
	ECONOMY = ECONOMY,
	REALM_ECONOMY = REALM_ECONOMY,
	SIEGE = SIEGE,
}
