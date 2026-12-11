--「ピィニャ」カードの共通の処理（このアプリで書いた発売前のカードのスクリプト。EDOPro に正式なものが入るまでのつなぎ）
--カテゴリとトークンの番号は .github/scripts/build_prerelease.py が付ける仮の番号と同じにする
Pinya={}
Pinya.SET=0xfe0          --「ピィニャ」（EDOPro がまだ番号を決めていないので、使われていない大きい番号）
Pinya.TOKEN=100990461    --「幸せの欠片トークン」（幻想魔族・光・星１・攻／守０）

--フィールドの「幸せの欠片トークン」の数（「〜の数によって」の効果で数える）
function Pinya.TokenCount(tp,s,o)
	return Duel.GetMatchingGroupCount(function(c) return c:IsFaceup() and c:IsCode(Pinya.TOKEN) end,tp or 0,s or LOCATION_MZONE,o or LOCATION_MZONE,nil)
end

--tp の効果で、p のフィールドに「幸せの欠片トークン」を特殊召喚できるか
function Pinya.CanSummonToken(tp,p,pos)
	return Duel.GetLocationCount(p,LOCATION_MZONE,tp)>0
		and Duel.IsPlayerCanSpecialSummonMonster(tp,Pinya.TOKEN,0,TYPES_TOKEN,0,0,1,RACE_ILLUSION,ATTRIBUTE_LIGHT,pos,p)
end

--tp の効果で、p のフィールドに「幸せの欠片トークン」を1体特殊召喚する。出したトークンを返す（出せなければ nil）
function Pinya.SummonToken(tp,p,pos)
	if not Pinya.CanSummonToken(tp,p,pos) then return nil end
	local token=Duel.CreateToken(tp,Pinya.TOKEN)
	if Duel.SpecialSummon(token,0,tp,p,false,false,pos)>0 then return token end
	return nil
end

--「フィールドのこのカードを対象とする効果が発動した時に発動する（同一チェーン上では１度まで）」
--発動した時に、その効果にチェーンして発動する（誘発即時の強制効果）。誘発効果にすると、チェーンの処理が終わってから
--発動することになり、対象のこのカードが手札に戻されたときなどに発動できなくなってしまう
function Pinya.TargetedCondition(e,tp,eg,ep,ev,re,r,rp)
	if not re:IsHasProperty(EFFECT_FLAG_CARD_TARGET) then return false end
	local g=Duel.GetChainInfo(ev,CHAININFO_TARGET_CARDS)
	return g~=nil and g:IsContains(e:GetHandler())
end
function Pinya.AddTargetedTrigger(c,desc,category,target,operation)
	local e=Effect.CreateEffect(c)
	e:SetDescription(desc)
	if category then e:SetCategory(category) end
	e:SetType(EFFECT_TYPE_QUICK_F)
	e:SetCode(EVENT_CHAINING)
	e:SetRange(LOCATION_MZONE)
	e:SetCountLimit(1,0,EFFECT_COUNT_CODE_CHAIN)
	e:SetCondition(Pinya.TargetedCondition)
	e:SetTarget(target)
	e:SetOperation(operation)
	c:RegisterEffect(e)
	return e
end

--③など：「相手フィールドに「幸せの欠片トークン」１体を守備表示で特殊召喚する」（強制の効果なので、出せなくても発動はする）
function Pinya.OppTokenTarget(e,tp,eg,ep,ev,re,r,rp,chk)
	if chk==0 then return true end
	Duel.SetOperationInfo(0,CATEGORY_TOKEN,nil,1,0,0)
	Duel.SetOperationInfo(0,CATEGORY_SPECIAL_SUMMON,nil,1,0,0)
end
function Pinya.OppTokenOperation(e,tp,eg,ep,ev,re,r,rp)
	Pinya.SummonToken(tp,1-tp,POS_FACEUP_DEFENSE)
end

--メインフェイズか（自分・相手のどちらのメインフェイズでも）
function Pinya.IsMainPhase()
	local ph=Duel.GetCurrentPhase()
	return ph==PHASE_MAIN1 or ph==PHASE_MAIN2
end
