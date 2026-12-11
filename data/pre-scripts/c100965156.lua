--ピィニャ・サークル
--str0:対象のモンスターのコントローラーのフィールドに「幸せの欠片トークン」を特殊召喚する
--str1:トークンを含む自分フィールドのモンスターで幻想魔族の融合モンスターを融合召喚する
Duel.LoadScript("pre_pinya.lua")
local s,id=GetID()
function s.initial_effect(c)
	--①：フィールドのモンスターを対象に、そのコントローラーのフィールドにトークンを守備表示で出す
	local e1=Effect.CreateEffect(c)
	e1:SetDescription(aux.Stringid(id,0))
	e1:SetCategory(CATEGORY_SPECIAL_SUMMON+CATEGORY_TOKEN)
	e1:SetType(EFFECT_TYPE_ACTIVATE)
	e1:SetCode(EVENT_FREE_CHAIN)
	e1:SetProperty(EFFECT_FLAG_CARD_TARGET)
	e1:SetHintTiming(0,TIMINGS_CHECK_MONSTER|TIMING_END_PHASE)
	e1:SetCountLimit(1,id)
	e1:SetTarget(s.tktg)
	e1:SetOperation(s.tkop)
	c:RegisterEffect(e1)
	--②：墓地のこのカードを除外して、自分フィールドのモンスター（トークンを含む）で幻想魔族の融合モンスターを融合召喚する。
	--相手フィールドのトークンも素材にできる
	local e2=Fusion.CreateSummonEff({handler=c,fusfilter=aux.FilterBoolFunction(Card.IsRace,RACE_ILLUSION),
		matfilter=Card.IsOnField,extrafil=s.fextra,desc=aux.Stringid(id,1)})
	e2:SetType(EFFECT_TYPE_IGNITION)
	e2:SetCode(0)
	e2:SetRange(LOCATION_GRAVE)
	e2:SetCountLimit(1,{id,1})
	e2:SetCost(aux.bfgcost)
	c:RegisterEffect(e2)
end
s.listed_names={Pinya.TOKEN}
function s.tkfilter(c,tp)
	return c:IsFaceup() and Pinya.CanSummonToken(tp,c:GetControler(),POS_FACEUP_DEFENSE)
end
function s.tktg(e,tp,eg,ep,ev,re,r,rp,chk,chkc)
	if chkc then return chkc:IsLocation(LOCATION_MZONE) and s.tkfilter(chkc,tp) end
	if chk==0 then return Duel.IsExistingTarget(s.tkfilter,tp,LOCATION_MZONE,LOCATION_MZONE,1,nil,tp) end
	Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_TARGET)
	Duel.SelectTarget(tp,s.tkfilter,tp,LOCATION_MZONE,LOCATION_MZONE,1,1,nil,tp)
	Duel.SetOperationInfo(0,CATEGORY_TOKEN,nil,1,0,0)
	Duel.SetOperationInfo(0,CATEGORY_SPECIAL_SUMMON,nil,1,0,0)
end
function s.tkop(e,tp,eg,ep,ev,re,r,rp)
	local tc=Duel.GetFirstTarget()
	if tc and tc:IsRelateToEffect(e) then Pinya.SummonToken(tp,tc:GetControler(),POS_FACEUP_DEFENSE) end
end
--相手フィールドの表側表示のトークン
function s.fextra(e,tp,mg)
	return Duel.GetMatchingGroup(function(c) return c:IsFaceup() and c:IsType(TYPE_TOKEN) and c:IsCanBeFusionMaterial() end,tp,0,LOCATION_MZONE,nil)
end
