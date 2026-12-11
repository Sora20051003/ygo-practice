--ハッピィニャ！プププニコール！！
--str0:レベル８の「ピィニャ」モンスターの上に重ねてX召喚する
--str1:他の「ピィニャ」モンスターをこのカードのX素材にする
--str2:その効果を「「幸せの欠片トークン」１体を破壊する」にする
Duel.LoadScript("pre_pinya.lua")
local s,id=GetID()
local ATTACH_MAX=3   --①：X素材にできる「ピィニャ」モンスターの数
function s.initial_effect(c)
	c:EnableReviveLimit()
	--レベル８モンスター×２体以上。フィールドにトークンがあれば、自分のレベル８の「ピィニャ」モンスターの上に重ねてX召喚もできる
	Xyz.AddProcedure(c,nil,8,2,s.ovfilter,aux.Stringid(id,0),Xyz.InfiniteMats,s.xyzop)
	--①：１ターンに１度、自分フィールドの他の「ピィニャ」モンスターを３体までX素材にする
	local e1=Effect.CreateEffect(c)
	e1:SetDescription(aux.Stringid(id,1))
	e1:SetType(EFFECT_TYPE_IGNITION)
	e1:SetProperty(EFFECT_FLAG_CARD_TARGET)
	e1:SetRange(LOCATION_MZONE)
	e1:SetCountLimit(1)
	e1:SetTarget(s.mattg)
	e1:SetOperation(s.matop)
	c:RegisterEffect(e1)
	--②：相手がモンスターの効果を発動した時、X素材を１つ取り除いて、その効果を「「幸せの欠片トークン」１体を破壊する」にする
	local e2=Effect.CreateEffect(c)
	e2:SetDescription(aux.Stringid(id,2))
	e2:SetType(EFFECT_TYPE_QUICK_O)
	e2:SetCode(EVENT_CHAINING)
	e2:SetRange(LOCATION_MZONE)
	e2:SetCountLimit(1,0,EFFECT_COUNT_CODE_CHAIN)
	e2:SetCondition(function(e,tp,eg,ep,ev,re,r,rp) return rp==1-tp and re:IsMonsterEffect() end)
	e2:SetCost(Cost.DetachFromSelf(1))
	e2:SetOperation(s.chop)
	c:RegisterEffect(e2)
end
s.listed_series={Pinya.SET}
s.listed_names={Pinya.TOKEN}
function s.ovfilter(c,tp,xyzc)
	return c:IsFaceup() and c:IsSetCard(Pinya.SET,xyzc,SUMMON_TYPE_XYZ,tp) and c:IsLevel(8)
end
function s.xyzop(e,tp,chk)
	if chk==0 then return Duel.IsExistingMatchingCard(aux.FaceupFilter(Card.IsType,TYPE_TOKEN),tp,LOCATION_MZONE,LOCATION_MZONE,1,nil) end
	return true
end
function s.matfilter(c)
	return c:IsFaceup() and c:IsSetCard(Pinya.SET) and not c:IsType(TYPE_TOKEN)
end
function s.mattg(e,tp,eg,ep,ev,re,r,rp,chk,chkc)
	local c=e:GetHandler()
	if chkc then return chkc:IsLocation(LOCATION_MZONE) and chkc:IsControler(tp) and chkc~=c and s.matfilter(chkc) end
	if chk==0 then return c:IsType(TYPE_XYZ) and Duel.IsExistingTarget(s.matfilter,tp,LOCATION_MZONE,0,1,c) end
	Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_XMATERIAL)
	Duel.SelectTarget(tp,s.matfilter,tp,LOCATION_MZONE,0,1,ATTACH_MAX,c)
end
function s.matop(e,tp,eg,ep,ev,re,r,rp)
	local c=e:GetHandler()
	if not c:IsRelateToEffect(e) or c:IsFacedown() then return end
	local g=Duel.GetTargetCards(e):Filter(function(tc) return not tc:IsImmuneToEffect(e) end,nil)
	if #g==0 then return end
	--X素材を持っているモンスターを重ねるときは、その素材を先に墓地へ送る（ルール）
	for tc in g:Iter() do
		local og=tc:GetOverlayGroup()
		if #og>0 then Duel.SendtoGrave(og,REASON_RULE) end
	end
	Duel.Overlay(c,g)
end
function s.chop(e,tp,eg,ep,ev,re,r,rp)
	--対象を取る効果なら対象を外して、処理を「トークンを破壊する」に置き換える
	Duel.ChangeTargetCard(ev,Group.CreateGroup())
	Duel.ChangeChainOperation(ev,s.repop)
end
function s.repop(e,tp,eg,ep,ev,re,r,rp)
	Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_DESTROY)
	local g=Duel.SelectMatchingCard(tp,function(c) return c:IsFaceup() and c:IsCode(Pinya.TOKEN) end,tp,LOCATION_MZONE,LOCATION_MZONE,1,1,nil)
	if #g>0 then Duel.Destroy(g,REASON_EFFECT) end
end
