export const getFieldPath = (field = {}) => {
  if (field.path) {
    return field.path;
  }

  if (field.isSpec) {
    return `specs.${field.name}`;
  }

  return field.name;
};
