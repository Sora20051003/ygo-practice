--ハッピィニャ！パパパレード！！
--str0:フィールドのカードを２枚まで破壊する
--str1:カード名が異なる「ピィニャ」カードをデッキから手札に加える
--str2:その特殊召喚を無効にし、そのモンスターを破壊する
--str3:このカードを自分のPゾーンに置く
Duel.LoadScript("pre_pinya.lua")
local s,id=GetID()
local TOKENS_IMMUNE=3    --P効果：トークンがこの数以上なら「ピィニャ」効果モンスターは相手の効果を受けにくくなる
local TOKENS_DESTROY=5   --P効果：トークンがこの数以上ならフィールドのカードを破壊できる
local DESTROY_MAX=2
function s.initial_effect(c)
	c:EnableReviveLimit()
	Synchro.AddProcedure(c,nil,1,1,Synchro.NonTuner(nil),1,99)
	Pendulum.AddProcedure(c,false)
	--P①（トークン３体以上）：自分の「ピィニャ」効果モンスターは、自身を対象とする効果以外の相手が発動した効果を受けない。
	--受ける側のカードで確かめたいので、対象のモンスターに効果を与える形にする
	local imm=Effect.CreateEffect(c)
	imm:SetType(EFFECT_TYPE_SINGLE)
	imm:SetCode(EFFECT_IMMUNE_EFFECT)
	imm:SetValue(s.immval)
	local p1=Effect.CreateEffect(c)
	p1:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_GRANT)
	p1:SetRange(LOCATION_PZONE)
	p1:SetTargetRange(LOCATION_MZONE,0)
	p1:SetCondition(function() return Pinya.TokenCount()>=TOKENS_IMMUNE end)
	p1:SetTarget(function(_,tc) return tc:IsFaceup() and tc:IsSetCard(Pinya.SET) and tc:IsType(TYPE_EFFECT) end)
	p1:SetLabelObject(imm)
	c:RegisterEffect(p1)
	--P①（トークン５体以上）：１ターンに１度、フィールドのカードを２枚まで破壊する
	local p2=Effect.CreateEffect(c)
	p2:SetDescription(aux.Stringid(id,0))
	p2:SetCategory(CATEGORY_DESTROY)
	p2:SetType(EFFECT_TYPE_IGNITION)
	p2:SetProperty(EFFECT_FLAG_CARD_TARGET)
	p2:SetRange(LOCATION_PZONE)
	p2:SetCountLimit(1)
	p2:SetCondition(function() return Pinya.TokenCount()>=TOKENS_DESTROY end)
	p2:SetTarget(s.destg)
	p2:SetOperation(s.desop)
	c:RegisterEffect(p2)
	--①：S召喚した場合、自分フィールドの他の「ピィニャ」カードとカード名が異なる「ピィニャ」カードをデッキから手札に加える
	local e1=Effect.CreateEffect(c)
	e1:SetDescription(aux.Stringid(id,1))
	e1:SetCategory(CATEGORY_TOHAND+CATEGORY_SEARCH)
	e1:SetType(EFFECT_TYPE_SINGLE+EFFECT_TYPE_TRIGGER_O)
	e1:SetCode(EVENT_SPSUMMON_SUCCESS)
	e1:SetProperty(EFFECT_FLAG_DELAY+EFFECT_FLAG_CARD_TARGET)
	e1:SetCountLimit(1,id)
	e1:SetCondition(function(e) return e:GetHandler():IsSummonType(SUMMON_TYPE_SYNCHRO) end)
	e1:SetTarget(s.thtg)
	e1:SetOperation(s.thop)
	c:RegisterEffect(e1)
	--②：相手がEXデッキからモンスターを特殊召喚する際、トークン１体をリリースして無効にし破壊する。その後、このカードを自分のPゾーンに置ける
	local e2=Effect.CreateEffect(c)
	e2:SetDescription(aux.Stringid(id,2))
	e2:SetCategory(CATEGORY_DISABLE_SUMMON+CATEGORY_DESTROY)
	e2:SetType(EFFECT_TYPE_QUICK_O)
	e2:SetCode(EVENT_SPSUMMON)
	e2:SetRange(LOCATION_MZONE)
	e2:SetCountLimit(1,{id,1})
	e2:SetCondition(s.negcon)
	e2:SetCost(s.negcost)
	e2:SetTarget(s.negtg)
	e2:SetOperation(s.negop)
	c:RegisterEffect(e2)
end
s.listed_series={Pinya.SET}
s.listed_names={Pinya.TOKEN}
function s.immval(e,te)
	local c=e:GetHandler()
	if te:GetOwnerPlayer()==c:GetControler() or not te:IsActivated() then return false end
	if not te:IsHasProperty(EFFECT_FLAG_CARD_TARGET) then return true end
	local g=Duel.GetChainInfo(0,CHAININFO_TARGET_CARDS)
	return not (g and g:IsContains(c))
end
function s.destg(e,tp,eg,ep,ev,re,r,rp,chk,chkc)
	if chkc then return chkc:IsOnField() end
	if chk==0 then return Duel.IsExistingTarget(nil,tp,LOCATION_ONFIELD,LOCATION_ONFIELD,1,nil) end
	Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_DESTROY)
	local g=Duel.SelectTarget(tp,nil,tp,LOCATION_ONFIELD,LOCATION_ONFIELD,1,DESTROY_MAX,nil)
	Duel.SetOperationInfo(0,CATEGORY_DESTROY,g,#g,0,0)
end
function s.desop(e,tp,eg,ep,ev,re,r,rp)
	if not e:GetHandler():IsRelateToEffect(e) then return end
	local g=Duel.GetTargetCards(e)
	if #g>0 then Duel.Destroy(g,REASON_EFFECT) end
end
function s.thfilter(c,code)
	return c:IsSetCard(Pinya.SET) and not c:IsCode(code) and c:IsAbleToHand()
end
function s.tgfilter(c,tp)
	return c:IsFaceup() and c:IsSetCard(Pinya.SET) and Duel.IsExistingMatchingCard(s.thfilter,tp,LOCATION_DECK,0,1,nil,c:GetCode())
end
function s.thtg(e,tp,eg,ep,ev,re,r,rp,chk,chkc)
	local c=e:GetHandler()
	if chkc then return chkc:IsOnField() and chkc:IsControler(tp) and chkc~=c and s.tgfilter(chkc,tp) end
	if chk==0 then return Duel.IsExistingTarget(s.tgfilter,tp,LOCATION_ONFIELD,0,1,c,tp) end
	Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_TARGET)
	Duel.SelectTarget(tp,s.tgfilter,tp,LOCATION_ONFIELD,0,1,1,c,tp)
	Duel.SetOperationInfo(0,CATEGORY_TOHAND,nil,1,tp,LOCATION_DECK)
end
function s.thop(e,tp,eg,ep,ev,re,r,rp)
	local tc=Duel.GetFirstTarget()
	if not tc or not tc:IsRelateToEffect(e) then return end
	Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_ATOHAND)
	local g=Duel.SelectMatchingCard(tp,s.thfilter,tp,LOCATION_DECK,0,1,1,nil,tc:GetCode())
	if #g>0 then
		Duel.SendtoHand(g,nil,REASON_EFFECT)
		Duel.ConfirmCards(1-tp,g)
	end
end
function s.extrasummon(c,tp)
	return c:IsSummonPlayer(1-tp) and c:IsSummonLocation(LOCATION_EXTRA)
end
function s.negcon(e,tp,eg,ep,ev,re,r,rp)
	return Duel.GetCurrentChain()==0 and eg:IsExists(s.extrasummon,1,nil,tp)
end
function s.costfilter(c)
	return c:IsType(TYPE_TOKEN) and c:IsReleasable()
end
function s.negcost(e,tp,eg,ep,ev,re,r,rp,chk)
	if chk==0 then return Duel.IsExistingMatchingCard(s.costfilter,tp,LOCATION_MZONE,0,1,nil) end
	Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_RELEASE)
	local g=Duel.SelectMatchingCard(tp,s.costfilter,tp,LOCATION_MZONE,0,1,1,nil)
	Duel.Release(g,REASON_COST)
end
function s.negtg(e,tp,eg,ep,ev,re,r,rp,chk)
	local g=eg:Filter(s.extrasummon,nil,tp)
	if chk==0 then return #g>0 end
	Duel.SetOperationInfo(0,CATEGORY_DISABLE_SUMMON,g,#g,0,0)
	Duel.SetOperationInfo(0,CATEGORY_DESTROY,g,#g,0,0)
end
function s.negop(e,tp,eg,ep,ev,re,r,rp)
	local c=e:GetHandler()
	local g=eg:Filter(s.extrasummon,nil,tp)
	Duel.NegateSummon(g)
	Duel.Destroy(g,REASON_EFFECT)
	if c:IsRelateToEffect(e) and Duel.CheckPendulumZones(tp) and Duel.SelectYesNo(tp,aux.Stringid(id,3)) then
		Duel.BreakEffect()
		Duel.MoveToField(c,tp,tp,LOCATION_PZONE,POS_FACEUP,true)
	end
end
