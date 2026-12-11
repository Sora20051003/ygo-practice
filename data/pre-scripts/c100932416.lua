--ピィニャ・ポッポム
--str0:属性が異なる「ピィニャ」モンスターをデッキから特殊召喚する
--str1:相手フィールドに「幸せの欠片トークン」を守備表示で特殊召喚する
--str2:「ピィニャ・ポッポム」の効果：幻想魔族モンスターしか特殊召喚できない
Duel.LoadScript("pre_pinya.lua")
local s,id=GetID()
function s.initial_effect(c)
	--①：風属性以外のフィールドの「ピィニャ」モンスターを対象に、それと属性が異なる「ピィニャ」モンスターをデッキから特殊召喚する
	local e1=Effect.CreateEffect(c)
	e1:SetDescription(aux.Stringid(id,0))
	e1:SetCategory(CATEGORY_SPECIAL_SUMMON)
	e1:SetType(EFFECT_TYPE_IGNITION)
	e1:SetProperty(EFFECT_FLAG_CARD_TARGET)
	e1:SetRange(LOCATION_MZONE)
	e1:SetCountLimit(1,id)
	e1:SetTarget(s.sptg)
	e1:SetOperation(s.spop)
	c:RegisterEffect(e1)
	--②：対象になった時、相手フィールドにトークンを守備表示で出す
	Pinya.AddTargetedTrigger(c,aux.Stringid(id,1),CATEGORY_SPECIAL_SUMMON+CATEGORY_TOKEN,Pinya.OppTokenTarget,Pinya.OppTokenOperation)
end
s.listed_series={Pinya.SET}
s.listed_names={Pinya.TOKEN}
function s.spfilter(c,e,tp,attr)
	return c:IsSetCard(Pinya.SET) and c:IsMonster() and not c:IsAttribute(attr) and c:IsCanBeSpecialSummoned(e,0,tp,false,false)
end
function s.tgfilter(c,e,tp)
	return c:IsFaceup() and c:IsSetCard(Pinya.SET) and not c:IsAttribute(ATTRIBUTE_WIND)
		and Duel.IsExistingMatchingCard(s.spfilter,tp,LOCATION_DECK,0,1,nil,e,tp,c:GetAttribute())
end
function s.sptg(e,tp,eg,ep,ev,re,r,rp,chk,chkc)
	if chkc then return chkc:IsLocation(LOCATION_MZONE) and s.tgfilter(chkc,e,tp) end
	if chk==0 then return Duel.GetLocationCount(tp,LOCATION_MZONE)>0
		and Duel.IsExistingTarget(s.tgfilter,tp,LOCATION_MZONE,LOCATION_MZONE,1,nil,e,tp) end
	Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_TARGET)
	Duel.SelectTarget(tp,s.tgfilter,tp,LOCATION_MZONE,LOCATION_MZONE,1,1,nil,e,tp)
	Duel.SetOperationInfo(0,CATEGORY_SPECIAL_SUMMON,nil,1,tp,LOCATION_DECK)
end
function s.spop(e,tp,eg,ep,ev,re,r,rp)
	local tc=Duel.GetFirstTarget()
	if Duel.GetLocationCount(tp,LOCATION_MZONE)>0 and tc and tc:IsRelateToEffect(e) and tc:IsFaceup() then
		Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_SPSUMMON)
		local g=Duel.SelectMatchingCard(tp,s.spfilter,tp,LOCATION_DECK,0,1,1,nil,e,tp,tc:GetAttribute())
		if #g>0 then Duel.SpecialSummon(g,0,tp,tp,false,false,POS_FACEUP) end
	end
	--このターン、自分は幻想魔族モンスターしか特殊召喚できない（特殊召喚できなかったときも適用する）
	local e1=Effect.CreateEffect(e:GetHandler())
	e1:SetType(EFFECT_TYPE_FIELD)
	e1:SetCode(EFFECT_CANNOT_SPECIAL_SUMMON)
	e1:SetProperty(EFFECT_FLAG_PLAYER_TARGET+EFFECT_FLAG_CLIENT_HINT)
	e1:SetDescription(aux.Stringid(id,2))
	e1:SetTargetRange(1,0)
	e1:SetTarget(function(_,sc) return not sc:IsRace(RACE_ILLUSION) end)
	e1:SetReset(RESET_PHASE|PHASE_END)
	Duel.RegisterEffect(e1,tp)
end
