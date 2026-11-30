type Side = 'long' | 'short'
type ExitKind = 'gain' | 'loss'
export function maximumOrderQuantity(price:number,balance:number,leverage:number,spot:boolean,side:Side):number {
    if (!price || price<=0 || !balance || balance<=0) return 0
    return spot ? (side==='long' ? balance/price : balance) : balance*leverage/price
}
export function displayOrderQuantity(size:string,unit:string,price:number):string {
    if (!size) return ''
    if (unit!=='USD') return size
    if (!price || price<=0) return '0.00'
    const value=parseFloat(size)*price
    return isNaN(value) ? '0.00' : value.toFixed(2)
}
export function orderValueAndMargin(size:string,price:number,leverage:number,spot:boolean) {
    const quantity=parseFloat(size)
    if (!Number.isFinite(quantity) || quantity<=0 || price<=0) return {value:0,margin:0}
    const value=quantity*price
    return {value,margin:spot ? value : value/leverage}
}
function direction(side:Side,kind:ExitKind) { return (side==='long' ? 1 : -1)*(kind==='gain' ? 1 : -1) }
export function exitPercent(exit:number,price:number,side:Side,kind:ExitKind) {
    return direction(side,kind)*(exit-price)/price*100
}
export function priceFromExitPercent(percent:number,price:number,side:Side,kind:ExitKind) {
    return price*(1+direction(side,kind)*percent/100)
}
