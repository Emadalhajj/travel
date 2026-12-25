/*
هذا هو الملف الرئيسي لإنشاء برنامج العمرة.

يقوم بالآتي:
1. يعرض فورم البيانات الأساسية
2. يراقب startDate و endDate
3. عند توفر التاريخين يجلب المنتجات المتاحة
4. يعرض المنتجات داخل ProductTabs
5. يجمع الخدمات المختارة داخل Summary
6. عند الحفظ يرسل payload إلى Redux
7. بعد النجاح يرجع إلى قائمة البرامج

*/
import React, { useCallback, useEffect, useRef } from "react";
import { Row, Col, Alert } from "react-bootstrap";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "react-toastify";
import { useTranslation } from "react-i18next";

// import PackageBasicInfoForm from "./PackageBasicInfoForm";
import ProductTabs from "../../../../Components/shared/products/ProductTabs";
import PackageSummaryPanel from "../../../../Components/shared/products/PackageSummaryPanel";

import usePackageForm from "./hooks/usePackageForm";
import useAvailableProducts from "../../../../hooks/products/useAvailableProducts";

// import {
//   createUmrahProgram,
// } from "../../../redux/umrah/umrahProgramSlice";

import { useDispatch } from "react-redux";
import {
  createUmrahProgram,
  updateUmrahProgram,
  fetchOneUmrahProgram,
} from "../../../../redux/umrah/umrahProgramSlice";
import PackageBasicInfoForm from "./PackageBasicInfoForm";
import PageHeader from "../../../../Components/layout/PageHeader";
import LoadingOverlay from "../../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../../Components/common/feedback/ErrorOverlay";
import DiscountSection from "./DiscountSection";
import { apiPreviewUmrahProgramPricing } from "../../../../services/api/admin/umrahPrograms";

export default function CreateUmrahPackagePage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const basicInfoFormRef = useRef(null);

  const { i18n } = useTranslation();
  const lang = i18n.language || "ar";
  const isArabic = lang === "ar";

  const { id } = useParams();
  const location = useLocation();
  const [programLoading, setProgramLoading] = React.useState(Boolean(id));
  const [programLoadError, setProgramLoadError] = React.useState("");
  const [loadedProgramId, setLoadedProgramId] = React.useState(null);
  const [pricingPreview, setPricingPreview] = React.useState(null);
  const [pricingPreviewLoading, setPricingPreviewLoading] = React.useState(false);
  const [pricingPreviewError, setPricingPreviewError] = React.useState("");

  // const isEditMode = Boolean(id);
  const isEditMode = location.pathname.includes("/edit/");
  const isCloneMode = location.pathname.includes("/clone/");

  const {
    basicInfo,
    setBasicInfo,
    selectedItems,
    discount,
    setDiscount,
    totals,
    loadingSave,
    setLoadingSave,
    formErrors,
    setFormErrors,
    addItem,
    removeItem,
    buildPayload,
    canLoadProducts,
    loadPackageForEdit,
  } = usePackageForm();

  const {
    availableProducts,
    loadingProducts,
    productsError,
    fetchProductsByDate,
  } = useAvailableProducts();

  const handleAvailabilityFormStateChange = useCallback(
    (formState) => {
      setBasicInfo((previous) => {
        const startDate = formState.startDate || "";
        const endDate = formState.endDate || "";
        const maxCapacity = formState.maxCapacity || 1;
        const pricingMode = formState.pricingMode || previous.pricingMode;
        const markupType = formState.markupType || previous.markupType;
        const markupValue = formState.markupValue ?? previous.markupValue;
        const sellingPrice = formState.sellingPrice ?? previous.sellingPrice;
        const sellingCurrency = formState.sellingCurrency || previous.sellingCurrency;
        const pricingPolicy = formState.pricingPolicy || previous.pricingPolicy;
        if (
          previous.startDate === startDate &&
          previous.endDate === endDate &&
          previous.maxCapacity === maxCapacity &&
          previous.pricingMode === pricingMode &&
          previous.markupType === markupType &&
          previous.markupValue === markupValue &&
          previous.sellingPrice === sellingPrice &&
          previous.sellingCurrency === sellingCurrency &&
          JSON.stringify(previous.pricingPolicy) === JSON.stringify(pricingPolicy)
        ) {
          return previous;
        }
        return {
          ...previous,
          startDate,
          endDate,
          maxCapacity,
          pricingMode,
          markupType,
          markupValue,
          sellingPrice,
          sellingCurrency,
          pricingPolicy,
        };
      });
    },
    [setBasicInfo],
  );

  useEffect(() => {
    if (!basicInfo.startDate || !basicInfo.endDate || selectedItems.length === 0) {
      setPricingPreview(null);
      setPricingPreviewError("");
      setPricingPreviewLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    setPricingPreview(null);
    setPricingPreviewError("");
    setPricingPreviewLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const response = await apiPreviewUmrahProgramPricing({
          startDate: basicInfo.startDate,
          endDate: basicInfo.endDate,
          capacity: { totalSeats: Number(basicInfo.maxCapacity || 1) },
          pricing: {
            mode: basicInfo.pricingMode || "AUTO",
            markup: {
              type: basicInfo.markupType || "AMOUNT",
              value: Number(basicInfo.markupValue || 0),
            },
            basePrice: Number(basicInfo.sellingPrice || 0),
            discountType: discount.discountType || "none",
            discountPercentage: Number(discount.discountPercentage || 0),
            discountAmount: Number(discount.discountAmount || 0),
            discountExpiresAt: discount.discountExpiresAt || null,
            currency: basicInfo.sellingCurrency || "SAR",
          },
          pricingPolicy: basicInfo.pricingPolicy,
          items: selectedItems.map(({ productId, category }) => ({ productId, category })),
        }, { signal: controller.signal });
        if (!controller.signal.aborted) {
          setPricingPreview(response.data?.data || response.data);
          setPricingPreviewLoading(false);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        setPricingPreviewError(
          error?.response?.data?.message ||
            (isArabic
              ? "تعذر احتساب سعر البرنامج من الخادم"
              : "Unable to calculate package pricing on the server"),
        );
        setPricingPreviewLoading(false);
      }
    }, 250);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    basicInfo.startDate,
    basicInfo.endDate,
    basicInfo.maxCapacity,
    basicInfo.pricingMode,
    basicInfo.markupType,
    basicInfo.markupValue,
    basicInfo.sellingPrice,
    basicInfo.sellingCurrency,
    basicInfo.pricingPolicy,
    discount,
    selectedItems,
    isArabic,
  ]);

  useEffect(() => {
    if (!canLoadProducts) return;

    fetchProductsByDate({
      startDate: basicInfo.startDate,
      endDate: basicInfo.endDate,
      pilgrimsCount: basicInfo.maxCapacity || 1,
    });
  }, [
    canLoadProducts,
    basicInfo.startDate,
    basicInfo.endDate,
    basicInfo.maxCapacity,
    fetchProductsByDate,
  ]);

  //useEffect
  useEffect(() => {
    if (!id) {
      setProgramLoading(false);
      setProgramLoadError("");
      setLoadedProgramId(null);
      return undefined;
    }

    let active = true;
    setProgramLoading(true);
    setProgramLoadError("");
    setLoadedProgramId(null);

    const loadProgram = async () => {
      try {
        const data = await dispatch(fetchOneUmrahProgram(id)).unwrap();

        if (!active) return;

        if (isCloneMode) {
          loadPackageForEdit({
            ...data,
            _id: null,
            nameAr: `${data.nameAr} (نسخة)`,
            nameEn: `${data.nameEn} (copy)`,
            status: "draft",
          });
        } else {
          loadPackageForEdit(data);

          //   toast.success(
          //   isArabic
          //     ? isEditMode
          //       ? "تم تعديل برنامج العمرة بنجاح"
          //       : "تم إنشاء برنامج العمرة بنجاح"
          //     : isEditMode
          //       ? "Umrah package updated successfully"
          //       : "Umrah package created successfully",
          // );
        }

        setLoadedProgramId(id);
      } catch (requestError) {
        if (!active) return;
        setProgramLoadError(
          requestError?.payload ||
            requestError?.message ||
            (isArabic
              ? "تعذر تحميل بيانات البرنامج"
              : "Unable to load program details"),
        );
      } finally {
        if (active) setProgramLoading(false);
      }
    };

    void loadProgram();
    return () => {
      active = false;
    };
  }, [dispatch, id, isArabic, isCloneMode, loadPackageForEdit]);

  const handleSavePackage = async () => {
    try {
      setLoadingSave(true);
      setFormErrors({});

      const formPayload = basicInfoFormRef.current?.getPayload?.() || {};
      const latestBasicInfo = formPayload.formState || {};
      const imageState = formPayload.imageState || {};
      const payload = buildPayload(latestBasicInfo);
      const requestData = new FormData();

      requestData.append("data", JSON.stringify(payload));

      imageState.images?.newImages?.forEach((file) => {
        requestData.append("images", file);
      });

      imageState.images?.deletedOldImages?.forEach((imagePath) => {
        requestData.append("deleteImages[]", imagePath);
      });

      if (isEditMode) {
        await dispatch(updateUmrahProgram({ id, data: requestData })).unwrap();
      } else {
        await dispatch(createUmrahProgram(requestData)).unwrap();
      }

      toast.success(
        isArabic
          ? isEditMode
            ? "تم تعديل برنامج العمرة بنجاح"
            : "تم إنشاء برنامج العمرة بنجاح"
          : isEditMode
            ? "Umrah package updated successfully"
            : "Umrah package created successfully",
      );

      navigate("/admin/umrah-program");
    } catch (error) {
      setFormErrors(error || {});

      toast.error(
        isArabic ? "حدث خطأ أثناء حفظ البرنامج" : "Failed to save package",
      );
    } finally {
      setLoadingSave(false);
    }
  };

  const canRenderPackage =
    !id || (loadedProgramId === id && !programLoading && !programLoadError);

  return (
    <div className="container-fluid position-relative py-3">
      <PageHeader
        titleAr={isEditMode ? "تعديل برنامج العمرة" : "إنشاء برنامج عمرة جديد"}
        titleEn={isEditMode ? "Edit Umrah Package" : "Create New Umrah Package"}
        subtitleAr="قم بإدخال معلومات البرنامج ثم اختر الخدمات المتاحة حسب الفترة المحددة."
        subtitleEn="Enter package information, then select available services by date."
      />
      <LoadingOverlay
        show={
          Boolean(id) &&
          (programLoading || loadedProgramId !== id) &&
          !programLoadError
        }
        text={
          isArabic
            ? "جارٍ تحميل بيانات البرنامج..."
            : "Loading program details..."
        }
      />
      <ErrorOverlay
        show={Boolean(id && programLoadError)}
        message={programLoadError}
      />

      {canRenderPackage && (
        <Row className="g-4">
          <Col lg={8}>
            <PackageBasicInfoForm
              key={id && basicInfo.nameAr ? id : "new-program"}
              ref={basicInfoFormRef}
              initialData={basicInfo}
              onSave={(data) => {
                setBasicInfo((prev) => ({
                  ...prev,
                  ...data,
                }));
              }}
              onFormStateChange={handleAvailabilityFormStateChange}
              errors={formErrors}
              loading={loadingSave}
            />
            <div className="mt-4">
              <DiscountSection discount={discount} setDiscount={setDiscount} />
            </div>

            <div className="mt-4">
              {!canLoadProducts && (
                <Alert variant="info" className="rounded-4">
                  {isArabic
                    ? "بعد تحديد تاريخ البداية والنهاية سيتم عرض الخدمات المتاحة تلقائياً."
                    : "Available services will appear automatically after selecting start and end dates."}
                </Alert>
              )}

              <ProductTabs
                startDate={basicInfo.startDate}
                endDate={basicInfo.endDate}
                availableProducts={availableProducts}
                selectedItems={selectedItems}
                loading={loadingProducts}
                error={productsError}
                onAddItem={addItem}
                onRemoveItem={removeItem}
                mode="admin"
              />
            </div>
          </Col>

          <Col lg={4}>
            <PackageSummaryPanel
              selectedItems={selectedItems}
              maxCapacity={basicInfo.maxCapacity}
              discount={discount}
              totals={pricingPreview?.summary || totals}
              pricingPreview={pricingPreview}
              pricingPreviewLoading={pricingPreviewLoading}
              pricingPreviewError={pricingPreviewError}
              loading={loadingSave}
              actionDisabled={pricingPreviewLoading || Boolean(pricingPreviewError)}
              onRemoveItem={removeItem}
              onAction={handleSavePackage}
              mode="admin"
            />
          </Col>
        </Row>
      )}
    </div>
  );
}
