import React, { useState } from "react";
import { Button, Form, InputGroup } from "react-bootstrap";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faEye, faEyeSlash } from "@fortawesome/free-solid-svg-icons";

export default function PasswordInput({
  label,
  name = "password",
  id,
  value,
  onChange,
  placeholder = "أدخل كلمة المرور",
  required = true,
  disabled = false,
  className = "",
  inputClassName = "focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500",
  showPasswordLabel = "إظهار كلمة المرور",
  hidePasswordLabel = "إخفاء كلمة المرور",
  errorMessage, // اختياري: لعرض رسالة خطأ تحت الحقل
  autoFocus = false,
  ...rest
}) {
  const [showPassword, setShowPassword] = useState(false);
  const inputId = id || name;

  const togglePasswordVisibility = () => {
    setShowPassword((prev) => !prev);
  };

  return (
    <Form.Group className={`mb-3 ${className}`}>
      {label && <Form.Label htmlFor={inputId}>{label}</Form.Label>}

      <InputGroup>
        <Form.Control
          id={inputId}
          type={showPassword ? "text" : "password"}
          name={name}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          required={required}
          disabled={disabled}
          autoFocus={autoFocus}
          {...rest}
          className={inputClassName}
        />

        {/* زر العين داخل الحقل */}
        <Button
          variant="outline-secondary"
          onClick={togglePasswordVisibility}
          type="button"
          disabled={disabled}
          className="border border-start-1 rounded-start-1 px-3 hover:bg-gray-100"
          aria-label={showPassword ? hidePasswordLabel : showPasswordLabel}
          title={showPassword ? hidePasswordLabel : showPasswordLabel}
        >
          <FontAwesomeIcon icon={showPassword ? faEyeSlash : faEye} />
        </Button>
      </InputGroup>

      {errorMessage && (
        <Form.Text className="text-danger">{errorMessage}</Form.Text>
      )}
    </Form.Group>
  );
}
