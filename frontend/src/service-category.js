const knownCategoryLabels = new Map([
  ["blueprint", "Blue Prints"],
  ["layout", "Layout Plans"]
]);

export function formatServiceCategory(category) {
  return knownCategoryLabels.get(category.toLowerCase()) ||
    category.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (letter) => letter.toUpperCase());
}
