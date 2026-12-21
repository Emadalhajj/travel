/*
تحويل:
"true"
الى 
true
و
"false"
الى 
false
يستخدم مع:

isActive
isFeatured
isDeleted
*/
export const normalizeBoolean = (value) => {
    if (typeof value === "boolean") return value;
    if (value === "true") return true;
    if (value === "false") return false;
    return false; // القيمة الافتراضية إذا لم تكن صحيحة أو خاطئة

}
