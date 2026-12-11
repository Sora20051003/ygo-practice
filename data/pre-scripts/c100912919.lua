--ハッピィニャ！パパパーティー！！
--str0:「ピィニャ」カードを手札に加える
--str1:フィールドのカードを手札に戻す
--str2:その効果を無効にする
--str3:このカードを自分のPゾーンに置く
Duel.LoadScript("pre_pinya.lua")
local s,id=GetID()
local TOKENS_NO_BATTLE_DESTROY=2   --P効果：トークンがこの数以上なら「ピィニャ」効果モンスターは戦闘で破壊されない
local TOKENS_SEARCH=4              --P効果：トークンがこの数以上なら「ピィニャ」カードを手札に加えられる
function s.initial_effect(c)
	c:EnableReviveLimit()
	--「ピィニャ」モンスター＋トークン１体以上
	Fusion.AddProcMixRep(c,true,true,s.tokenmat,1,99,s.pinyamat)
	Pendulum.AddProcedure(c,false)
	--P①（トークン２体以上）：自分の「ピィニャ」効果モンスターは戦闘では破壊されない
	local p1=Effect.CreateEffect(c)
	p1:SetType(EFFECT_TYPE_FIELD)
	p1:SetCode(EFFECT_INDESTRUCTABLE_BATTLE)
	p1:SetRange(LOCATION_PZONE)
	p1:SetTargetRange(LOCATION_MZONE,0)
	p1:SetCondition(function() return Pinya.TokenCount()>=TOKENS_NO_BATTLE_DESTROY end)
	p1:SetTarget(function(_,tc) return tc:IsSetCard(Pinya.SET) and tc:IsType(TYPE_EFFECT) end)
	p1:SetValue(1)
	c:RegisterEffect(p1)
	--P①（トークン４体以上）：１ターンに１度、デッキ・墓地・除外状態の「ピィニャ」カードを手札に加える
	local p2=Effect.CreateEffect(c)
	p2:SetDescription(aux.Stringid(id,0))
	p2:SetCategory(CATEGORY_TOHAND+CATEGORY_SEARCH)
	p2:SetType(EFFECT_TYPE_IGNITION)
	p2:SetRange(LOCATION_PZONE)
	p2:SetCountLimit(1)
	p2:SetCondition(function() return Pinya.TokenCount()>=TOKENS_SEARCH end)
	p2:SetTarget(s.thtg)
	p2:SetOperation(s.thop)
	c:RegisterEffect(p2)
	--①：融合召喚した場合、素材にしたトークンの数までフィールドのカードを手札に戻す
	local e1=Effect.CreateEffect(c)
	e1:SetDescription(aux.Stringid(id,1))
	e1:SetCategory(CATEGORY_TOHAND)
	e1:SetType(EFFECT_TYPE_SINGLE+EFFECT_TYPE_TRIGGER_O)
	e1:SetCode(EVENT_SPSUMMON_SUCCESS)
	e1:SetProperty(EFFECT_FLAG_DELAY+EFFECT_FLAG_CARD_TARGET)
	e1:SetCountLimit(1,id)
	e1:SetCondition(function(e) return e:GetHandler():IsSummonType(SUMMON_TYPE_FUSION) and e:GetLabel()>0 end)
	e1:SetTarget(s.rttg)
	e1:SetOperation(s.rtop)
	c:RegisterEffect(e1)
	--素材にしたトークンの数を①に覚えさせる（融合召喚の時点で数える）
	local e0=Effect.CreateEffect(c)
	e0:SetType(EFFECT_TYPE_SINGLE)
	e0:SetCode(EFFECT_MATERIAL_CHECK)
	e0:SetValue(function(e,fc) e:GetLabelObject():SetLabel(fc:GetMaterial():FilterCount(Card.IsType,nil,TYPE_TOKEN)) end)
	e0:SetLabelObject(e1)
	c:RegisterEffect(e0)
	--②：フィールド・墓地のカードを対象とする効果以外の効果を相手が発動した時、トークン１体をリリースして無効にする。その後、このカードを自分のPゾーンに置ける
	local e2=Effect.CreateEffect(c)
	e2:SetDescription(aux.Stringid(id,2))
	e2:SetCategory(CATEGORY_DISABLE)
	e2:SetType(EFFECT_TYPE_QUICK_O)
	e2:SetCode(EVENT_CHAINING)
	e2:SetProperty(EFFECT_FLAG_DAMAGE_STEP+EFFECT_FLAG_DAMAGE_CAL)
	e2:SetRange(LOCATION_MZONE)
	e2:SetCountLimit(1,{id,1})
	e2:SetCondition(s.discon)
	e2:SetCost(s.discost)
	e2:SetTarget(s.distg)
	e2:SetOperation(s.disop)
	c:RegisterEffect(e2)
end
s.listed_series={Pinya.SET}
s.listed_names={Pinya.TOKEN}
s.material_setcode=Pinya.SET
function s.pinyamat(c,fc,sumtype,tp)
	return c:IsSetCard(Pinya.SET,fc,sumtype,tp) and c:IsMonster()
end
function s.tokenmat(c,fc,sumtype,tp)
	return c:IsType(TYPE_TOKEN,fc,sumtype,tp)
end
function s.thfilter(c)
	return c:IsSetCard(Pinya.SET) and (c:IsFaceup() or not c:IsLocation(LOCATION_REMOVED)) and c:IsAbleToHand()
end
function s.thtg(e,tp,eg,ep,ev,re,r,rp,chk)
	if chk==0 then return Duel.IsExistingMatchingCard(s.thfilter,tp,LOCATION_DECK|LOCATION_GRAVE|LOCATION_REMOVED,0,1,nil) end
	Duel.SetOperationInfo(0,CATEGORY_TOHAND,nil,1,tp,LOCATION_DECK|LOCATION_GRAVE|LOCATION_REMOVED)
end
function s.thop(e,tp,eg,ep,ev,re,r,rp)
	if not e:GetHandler():IsRelateToEffect(e) then return end
	Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_ATOHAND)
	local g=Duel.SelectMatchingCard(tp,aux.NecroValleyFilter(s.thfilter),tp,LOCATION_DECK|LOCATION_GRAVE|LOCATION_REMOVED,0,1,1,nil)
	if #g>0 then
		Duel.SendtoHand(g,nil,REASON_EFFECT)
		Duel.ConfirmCards(1-tp,g)
	end
end
function s.rttg(e,tp,eg,ep,ev,re,r,rp,chk,chkc)
	if chkc then return chkc:IsOnField() and chkc:IsAbleToHand() end
	if chk==0 then return Duel.IsExistingTarget(Card.IsAbleToHand,tp,LOCATION_ONFIELD,LOCATION_ONFIELD,1,nil) end
	Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_RTOHAND)
	local g=Duel.SelectTarget(tp,Card.IsAbleToHand,tp,LOCATION_ONFIELD,LOCATION_ONFIELD,1,e:GetLabel(),nil)
	Duel.SetOperationInfo(0,CATEGORY_TOHAND,g,#g,0,0)
end
function s.rtop(e,tp,eg,ep,ev,re,r,rp)
	local g=Duel.GetTargetCards(e)
	if #g>0 then Duel.SendtoHand(g,nil,REASON_EFFECT) end
end
--フィールドか墓地のカードを対象とする効果か
function s.targetsfieldorgy(ev,re)
	if not re:IsHasProperty(EFFECT_FLAG_CARD_TARGET) then return false end
	local g=Duel.GetChainInfo(ev,CHAININFO_TARGET_CARDS)
	return g~=nil and g:IsExists(Card.IsLocation,1,nil,LOCATION_ONFIELD|LOCATION_GRAVE)
end
function s.discon(e,tp,eg,ep,ev,re,r,rp)
	return rp==1-tp and not e:GetHandler():IsStatus(STATUS_BATTLE_DESTROYED) and Duel.IsChainDisablable(ev)
		and not s.targetsfieldorgy(ev,re)
end
function s.costfilter(c)
	return c:IsType(TYPE_TOKEN) and c:IsReleasable()
end
function s.discost(e,tp,eg,ep,ev,re,r,rp,chk)
	if chk==0 then return Duel.IsExistingMatchingCard(s.costfilter,tp,LOCATION_MZONE,0,1,nil) end
	Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_RELEASE)
	local g=Duel.SelectMatchingCard(tp,s.costfilter,tp,LOCATION_MZONE,0,1,1,nil)
	Duel.Release(g,REASON_COST)
end
function s.distg(e,tp,eg,ep,ev,re,r,rp,chk)
	if chk==0 then return true end
	Duel.SetOperationInfo(0,CATEGORY_DISABLE,eg,1,0,0)
end
function s.disop(e,tp,eg,ep,ev,re,r,rp)
	local c=e:GetHandler()
	if Duel.NegateEffect(ev) and c:IsRelateToEffect(e) and Duel.CheckPendulumZones(tp)
		and Duel.SelectYesNo(tp,aux.Stringid(id,3)) then
		Duel.BreakEffect()
		Duel.MoveToField(c,tp,tp,LOCATION_PZONE,POS_FACEUP,true)
	end
end
